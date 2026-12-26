'use strict';
// tests/kr-dart-quarters.test.js — standalone runner (node tests/kr-dart-quarters.test.js, exit 0/1).
// W2 (19.12.2026): OpenDART (Korea) quarterly revenue shadow store. lib/kr-dart-quarters.js,
// scripts/fetch-kr-dart-quarters.js and scripts/kr-dart-shadow-report.js against recorded answers and fakes in temp
// directories. No live network, no write to the live store (sha256 of kr.json before and after).
// The SK hynix rows in tests/fixtures/kr-dart/ are real OpenDART answers of 19.12.2026, trimmed to six rows each.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const zlib = require('node:zlib');

https.get = () => { throw new Error('live network access in a test'); };
https.request = () => { throw new Error('live network access in a test'); };

const ROOT = path.join(__dirname, '..');
const LIVE = path.join(ROOT, 'external-data', 'exchange-quarters', 'kr.json');
const sha = (f) => (fs.existsSync(f) ? crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') : 'absent');
const liveBefore = sha(LIVE);
const K = require('../lib/kr-dart-quarters.js');
const F = require('../scripts/fetch-kr-dart-quarters.js');
const R = require('../scripts/kr-dart-shadow-report.js');

let failed = 0;
async function t(name, fn) {
  try { await fn(); console.log('  ok  ' + name); } catch (e) { failed += 1; console.log('  FAIL ' + name + '\n       ' + String(e.stack).split('\n').slice(0, 4).join('\n       ')); }
}
const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'kr-dart', n + '.json'), 'utf8'));
const FAKE_KEY = 'f'.repeat(8) + '0123456789abcdef0123456789abcdef'; // 40 characters, not a real key
const tmp = () => fs.mkdtempSync(path.join(process.env.KR_DART_TEST_TMP || os.tmpdir(), 'krdart-'));

function zipOf(name, text) {
  const data = Buffer.from(text, 'utf8');
  const comp = zlib.deflateRawSync(data);
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0, 6); h.writeUInt16LE(8, 8);
  h.writeUInt32LE(0, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22);
  h.writeUInt16LE(Buffer.byteLength(name), 26); h.writeUInt16LE(0, 28);
  return Buffer.concat([h, Buffer.from(name), comp]);
}
const corpXml = (rows) => '<?xml version="1.0" encoding="UTF-8"?><result>'
  + rows.map(([corp, name, stock]) => `<list><corp_code>${corp}</corp_code><corp_name>${name}</corp_name><stock_code>${stock}</stock_code><modify_date>20261201</modify_date></list>`).join('')
  + '<list><corp_code>99999999</corp_code><corp_name>unlisted</corp_name><stock_code> </stock_code><modify_date>20261201</modify_date></list></result>';

function boardDay(dir, rows) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'semiconductors.json'), JSON.stringify({ date: path.basename(dir), cohort: { profitable: rows } }));
  fs.writeFileSync(path.join(dir, '_excluded.json'), JSON.stringify({ x: 1 }));
  return dir;
}
const rev = (sj, value, ytd, extra = {}) => ({ rcept_no: '20261114000001', sj_div: sj, account_id: 'ifrs-full_Revenue', account_nm: '매출액', thstrm_amount: value, thstrm_add_amount: ytd, currency: 'KRW', ...extra });

(async () => {
  await t('parseAmount: separators, blanks, refusal of anything else', () => {
    assert.equal(K.parseAmount('104,615,483,000,000'), 104615483000000);
    assert.equal(K.parseAmount('-5'), -5);
    for (const blank of [null, undefined, '', ' ', '-']) assert.equal(K.parseAmount(blank), null);
    assert.throws(() => K.parseAmount('1.5'), /unparseable/);
    assert.throws(() => K.parseAmount('12a'), /unparseable/);
    assert.throws(() => K.parseAmount('99999999999999999999'), /safe integer/);
  });

  await t('pickRevenue on the real SK hynix answers: three months and year to date per report', () => {
    const q1 = K.pickRevenue(fx('hynix-2026-11013-cfs').list);
    const h1 = K.pickRevenue(fx('hynix-2026-11012-cfs').list);
    const q3 = K.pickRevenue(fx('hynix-2026-11014-cfs').list);
    const fy = K.pickRevenue(fx('hynix-2025-11011-cfs').list);
    assert.deepEqual([q1.value, q1.ytd], [52576287000000, 52576287000000]);
    assert.deepEqual([h1.value, h1.ytd], [79318746000000, 131895033000000]);
    assert.deepEqual([q3.value, q3.ytd], [104615483000000, 236510516000000]);
    assert.deepEqual([fy.value, fy.ytd, fy.account, fy.sjDiv], [97146675000000, null, 'ifrs-full_Revenue', 'CIS']);
  });

  await t('pickRevenue: fixed rank, duplicates, ambiguity, currency, no line', () => {
    assert.equal(K.pickRevenue([rev('IS', '10', '10'), rev('CIS', '10', '10')]).value, 10, 'the same line in IS and CIS counts once');
    assert.equal(K.pickRevenue([rev('IS', '10', '10'), rev('CIS', '11', '11')]).gap, 'ambiguous-revenue-line');
    assert.equal(K.pickRevenue([rev('BS', '10', '10'), rev('SCE', '10', '10')]).gap, 'no-revenue-line', 'only IS and CIS rows count');
    const byName = K.pickRevenue([{ sj_div: 'IS', account_id: '-표준계정코드 미사용-', account_nm: '매출 액', thstrm_amount: '7', thstrm_add_amount: '', currency: 'KRW' }]);
    assert.deepEqual([byName.account, byName.value], ['매출액', 7], 'label fallback, spaces ignored');
    const idBeatsName = K.pickRevenue([{ sj_div: 'IS', account_id: 'x', account_nm: '매출액', thstrm_amount: '1', currency: 'KRW' }, rev('IS', '2', '2')]);
    assert.equal(idBeatsName.value, 2, 'the XBRL element outranks a label, whatever the size');
    assert.equal(K.pickRevenue([rev('IS', '1', '1', { currency: 'USD' })]).gap, 'currency-not-krw');
    assert.equal(K.pickRevenue([rev('IS', '1', '1', { currency: '' })]).gap, 'currency-missing');
  });

  await t('singleQuarters: printed quarters, Q4 = FY - 9M only as computed, and every withheld case is a named gap', () => {
    const o = (basis, value, ytd, account = 'ifrs-full_Revenue') => [{ basis, account, sjDiv: 'CIS', value, ytd, confirmedBy: [] }];
    const c = { accMt: '12', reports: {
      '2025-11013': o('CFS', 19000000000000, 19000000000000),
      '2025-11012': o('CFS', 22551071000000, 41551071000000),
      '2025-11014': o('CFS', 24448929000000, 66000000000000),
      '2025-11011': o('CFS', 97146675000000, null),
      '2026-11013': o('CFS', 52576287000000, 52576287000000),
      '2026-11012': o('CFS', 79318746000000, 131895033000000),
      '2026-11014': o('CFS', 104615483000000, 236510516000000),
    } };
    const q = K.singleQuarters(c);
    assert.equal(q['2026-03-31'].value, 52576287000000);
    assert.equal(q['2026-06-30'].value, 79318746000000);
    assert.equal(q['2026-09-30'].value, 104615483000000);
    const q4 = K.singleQuarters(c, { scopeChecked: true })['2025-12-31'];
    assert.deepEqual([q['2025-12-31'].value, q['2025-12-31'].gap, q['2025-12-31'].computed, q['2025-12-31'].derived], [null, 'scope-unconfirmed', 97146675000000 - 66000000000000, true]);
    assert.deepEqual([q4.value, q4.gap, q4.computed], [97146675000000 - 66000000000000, undefined, undefined], 'only for a caller that checks the scope itself');
    // REAL 097950.KS (CJ CheilJedang) 2025 as filed; the store has no Q1 report, its amount is half year minus second quarter.
    // The annual report covers fewer businesses than the nine months, which the revenue rows alone cannot show.
    const cj = K.singleQuarters({ accMt: '12', reports: { '2025-11013': o('CFS', 7208471055000, 7208471055000), '2025-11012': o('CFS', 7237175773000, 14445646828000),
      '2025-11014': o('CFS', 7439500106000, 21885146934000), '2025-11011': o('CFS', 27342589100000, null) } })['2025-12-31'];
    assert.deepEqual([cj.value, cj.gap, cj.computed], [null, 'scope-unconfirmed', 5457442166000]);
    const gapOf = (reports, end, accMt = '12') => K.singleQuarters({ accMt, reports })[end];
    assert.equal(gapOf({ '2025-11011': o('CFS', 100, null), '2025-11014': o('OFS', 10, 70) }, '2025-12-31').gap, 'basis-mixed');
    assert.equal(gapOf({ '2025-11011': o('CFS', 100, null), '2025-11014': o('CFS', 10, 70, '매출액') }, '2025-12-31').gap, 'account-mixed');
    assert.equal(gapOf({ '2025-11011': o('CFS', 60, null), '2025-11014': o('CFS', 10, 70) }, '2025-12-31').gap, 'negative-derived-q4');
    assert.equal(gapOf({ '2025-11011': o('CFS', 100, null) }, '2025-12-31').gap, 'no-q3-report');
    assert.equal(gapOf({ '2026-11012': o('CFS', 50, 50) }, '2026-06-30').gap, 'three-month-equals-ytd', 'cumulative printed as three months');
    assert.equal(gapOf({ '2026-11013': o('CFS', 40, 40), '2026-11012': o('CFS', 50, 95) }, '2026-06-30').gap, 'ytd-chain-differs');
    assert.equal(gapOf({ '2026-11013': o('CFS', 40, 40), '2026-11012': o('CFS', 50, 90) }, '2026-06-30').value, 50);
    assert.deepEqual(K.singleQuarters({ accMt: '03', reports: c.reports }), {}, 'a March fiscal year gives no quarters');
    const gapObs = K.singleQuarters({ accMt: '12', reports: { '2026-11014': [{ basis: 'CFS', gap: 'no-revenue-line', confirmedBy: [] }] } });
    assert.equal(gapObs['2026-09-30'].gap, 'no-revenue-line');
  });

  await t('reportWindow and mapping (letters in new KRX codes, preferred shares, unmapped)', () => {
    assert.deepEqual(K.reportWindow('2026-12-19', 6, 20), ['2026-11014', '2026-11012', '2026-11013', '2025-11011', '2025-11014', '2025-11012', '2025-11013']);
    assert.deepEqual(K.reportWindow('2026-10-10', 2, 20), ['2026-11012'], 'Q3 2026 is not due 10 days after its end');
    const codes = K.parseCorpCodes(corpXml([['00164779', 'SK하이닉스', '000660'], ['01000001', '신규', '0009K0'], ['00111111', '보통', '003530']]));
    assert.equal(codes.size, 3, 'the unlisted record is skipped');
    assert.deepEqual(K.mapTicker('000660.KS', codes), { corpCode: '00164779', name: 'SK하이닉스', mapping: 'direct' });
    assert.equal(K.mapTicker('0009K0.KS', codes).corpCode, '01000001');
    assert.deepEqual(K.mapTicker('003535.KS', codes), { corpCode: '00111111', name: '보통', mapping: 'preferred-via-common' });
    assert.equal(K.mapTicker('123456.KQ', codes), null);
    assert.equal(K.mapTicker('AAPL', codes), null);
    assert.throws(() => K.parseCorpCodes('<result></result>'), /no <list>/);
    const dup = K.parseCorpCodes(corpXml([['00000001', 'a', '111110'], ['00000002', 'b', '111110']]));
    assert.equal(dup.has('111110'), false, 'a stock code on two companies maps to none');
  });

  // ── the key watcher: made red on test data (a message and a store text that carry the fake key) ──────────────
  await t('watcher: assertNoKey fires on a text with the key and passes without it; redactKey removes every copy', () => {
    const leaked = 'https://opendart.fss.or.kr/api/x.json?crtfc_key=' + FAKE_KEY + ' -> HTTP 500 ' + FAKE_KEY;
    assert.throws(() => K.assertNoKey(leaked, FAKE_KEY, 'kr.json'), /key found in kr\.json/, 'RED on purpose: the watcher sees the key');
    const clean = K.redactKey(leaked, FAKE_KEY);
    assert.ok(!clean.includes(FAKE_KEY));
    assert.ok(!clean.includes('crtfc_key='));
    assert.equal(clean.split('<OPENDART_API_KEY>').length - 1, 1);
    assert.doesNotThrow(() => K.assertNoKey(clean, FAKE_KEY, 'kr.json'));
    // the URL-encoded form of an odd key is redacted and caught too (security review L1)
    const odd = 'a b/c';
    assert.equal(K.redactKey('x?crtfc_key=' + encodeURIComponent(odd), odd), 'x');
    assert.throws(() => K.assertNoKey('crtfc_key=' + encodeURIComponent(odd), odd, 'log'), /key found/);
  });

  await t('parseCorpCodes: CDATA, unterminated tags and a long broken document stay fast and safe', () => {
    const codes = K.parseCorpCodes('<result><list><corp_code><![CDATA[00000001]]></corp_code><corp_name><![CDATA[이름]]></corp_name><stock_code>123450</stock_code></list></result>');
    assert.deepEqual(codes.get('123450'), { corpCode: '00000001', name: '이름' });
    const t0 = Date.now();
    assert.equal(K.parseCorpCodes('<list><stock_code>' + ' '.repeat(200000) + '<list>'.repeat(40000)).size, 0, 'no record without a closing tag');
    assert.ok(Date.now() - t0 < 2000, 'broken input parsed in ' + (Date.now() - t0) + ' ms');
  });

  // ── fetch script end to end against fakes ─────────────────────────────────────────────────────────────────
  const corpZip = zipOf('CORPCODE.xml', corpXml([['00164779', 'SK하이닉스', '000660'], ['00222222', '분기보고', '222220'], ['00333333', '삼월결산', '333330']]));
  const board = (dir) => boardDay(dir, [
    { ticker: '000660.KS', pit: { revenueQ: [78536611089.7627, 59545923109.0074, 39469907190.1503], revenueQEnds: ['2026-09-30', '2026-06-30', '2026-03-31'], reportingCurrencyOriginal: 'KRW', fxRateApplied: 0.0007507169 } },
    { ticker: '222220.KQ', pit: { revenueQ: [1000], revenueQEnds: ['2026-09-30'], reportingCurrencyOriginal: 'KRW', fxRateApplied: 0.001 } },
    { ticker: '333330.KS', pit: { revenueQ: [1], revenueQEnds: ['2026-09-30'], reportingCurrencyOriginal: 'KRW', fxRateApplied: 0.001 } },
    { ticker: '444440.KQ', pit: null },
    { ticker: '9988.HK', pit: null },
  ]);
  function fakeDart({ failWith = null, statusFor = null } = {}) {
    const calls = [];
    const answers = {
      '00164779 2026-11013': fx('hynix-2026-11013-cfs'), '00164779 2026-11012': fx('hynix-2026-11012-cfs'),
      '00164779 2026-11014': fx('hynix-2026-11014-cfs'), '00164779 2025-11011': fx('hynix-2025-11011-cfs'),
    };
    const getJson = async (u) => {
      const q = new URL(u).searchParams;
      assert.equal(q.get('crtfc_key'), FAKE_KEY);
      const ep = new URL(u).pathname.split('/').pop();
      calls.push(ep + ' ' + (q.get('corp_code') || '') + ' ' + (q.get('bsns_year') || '') + '-' + (q.get('reprt_code') || '') + ' ' + (q.get('fs_div') || ''));
      if (failWith) throw new Error(u + ' -> ' + failWith);
      const forced = statusFor ? statusFor(ep, q) : null;
      if (forced) return { status: forced, message: 'fake status' };
      if (ep === 'company.json') return { status: '000', acc_mt: q.get('corp_code') === '00333333' ? '03' : '12' };
      const corp = q.get('corp_code'), key = q.get('bsns_year') + '-' + q.get('reprt_code');
      if (corp === '00164779') return answers[corp + ' ' + key] && q.get('fs_div') === 'CFS' ? answers[corp + ' ' + key] : { status: '013', message: '조회된 데이타가 없습니다.' };
      if (corp === '00222222' && key === '2026-11014') {
        return q.get('fs_div') === 'CFS' ? { status: '013', message: 'none' } : { status: '000', list: [{ ...rev('IS', '1,000,000', '3,000,000'), corp_code: corp, bsns_year: '2026', reprt_code: '11014' }] };
      }
      return { status: '013', message: 'none' };
    };
    const getBuffer = async (u) => { calls.push('corpCode'); if (failWith) throw new Error(u + ' -> ' + failWith); return corpZip; };
    return { calls, getJson, getBuffer };
  }
  const run = (dir, dart, extra = {}) => {
    const logs = [];
    return F.main({ argv: [], minListedCodes: 1, key: FAKE_KEY, liveStore: path.join(dir, 'kr.json'), boardDir: path.join(dir, 'board', '2026-12-18'), pauseMs: 0,
      now: () => new Date('2026-12-19T13:00:00Z'), log: (m) => logs.push(m), getJson: dart.getJson, getBuffer: dart.getBuffer, ...extra })
      .then((r) => ({ r, logs }));
  };

  await t('fetch: first run maps, asks, stores raw lines with basis; unresolved mapping is retried', async () => {
    const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
    const d1 = fakeDart();
    const { r } = await run(dir, d1);
    assert.equal(r.exitCode, 0);
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'kr.json'), 'utf8'));
    assert.deepEqual(Object.keys(s.tickers).sort(), ['000660.KS', '222220.KQ', '333330.KS']);
    assert.deepEqual(s.fetchState.unmapped, ['444440.KQ']);
    assert.equal(s.companies['00333333'].accMt, '03');
    assert.deepEqual(Object.keys(s.companies['00333333'].reports), [], 'no report call for a March fiscal year');
    assert.ok(!d1.calls.some((c) => c.includes('00333333') && c.startsWith('fnltt')));
    const h = s.companies['00164779'].reports;
    assert.equal(h['2026-11014'][0].value, 104615483000000);
    assert.equal(h['2026-11014'][0].basis, 'CFS');
    assert.equal(h['2026-11014'][0].confirmedBy[0].updateDate, fx('hynix-2026-11014-cfs').list[0].rcept_no);
    assert.equal(s.companies['00222222'].reports['2026-11014'][0].basis, 'OFS', 'CFS 013 asks the separate statements');
    assert.equal(s.fetchState.reports['00164779']['2026-11011'], undefined, '2026 annual is not in the window yet');
    assert.equal(s.fetchState.reports['00164779']['2025-11014'].status, '013');
    assert.equal(s.fetchState.corpCodeAt, undefined, 'an unresolved ticker prevents seven-day caching');
    const d2 = fakeDart();
    const { r: r2 } = await run(dir, d2);
    assert.equal(r2.calls, 1, 'only the incomplete company list is retried: ' + d2.calls.join(', '));
    assert.equal(d2.calls[0], 'corpCode');
  });

  await t('fetch: a 020 stops asking, keeps what was read, exit 0; a key status stops with exit 1', async () => {
    const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
    let n = 0;
    const quota = fakeDart({ statusFor: (ep) => (ep.startsWith('fnltt') && ++n > 2 ? '020' : null) });
    const { r } = await run(dir, quota);
    assert.equal(r.exitCode, 0);
    assert.match(r.stop.reason, /020/);
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'kr.json'), 'utf8'));
    assert.ok(Object.values(s.companies).some((c) => Object.keys(c.reports).length), 'the reports read before the stop are kept');
    const dir2 = tmp(); board(path.join(dir2, 'board', '2026-12-18'));
    const bad = fakeDart({ statusFor: (ep) => (ep === 'company.json' ? '010' : null) });
    const { r: r2 } = await run(dir2, bad);
    assert.equal(r2.exitCode, 1);
    assert.match(r2.stop.reason, /010.*key or access/);
    assert.equal(bad.calls.filter((c) => c.startsWith('company')).length, 1, 'nothing more is asked after a key status');
  });

  await t('watcher in the script: request errors carrying the URL never reach the log or the store with the key', async () => {
    const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
    const { r, logs } = await run(dir, fakeDart({ failWith: 'HTTP 500 (nicht wiederholbar)' }));
    assert.equal(r.exitCode, 1, 'corpCode.xml failed and nothing is mapped: the run is red');
    assert.ok(logs.length > 1);
    for (const l of logs) assert.ok(!l.includes(FAKE_KEY), 'key in a log line: ' + l);
    assert.ok(logs.every((l) => !l.includes('crtfc_key=')), 'the key query is removed from every log line');
    const text = fs.existsSync(path.join(dir, 'kr.json')) ? fs.readFileSync(path.join(dir, 'kr.json'), 'utf8') : '';
    assert.ok(!text.includes(FAKE_KEY));
    // the report calls too: a mapped store whose reports are due again, every call failing with the URL in the message
    const dir2 = tmp(); board(path.join(dir2, 'board', '2026-12-18'));
    await run(dir2, fakeDart());
    const s = JSON.parse(fs.readFileSync(path.join(dir2, 'kr.json'), 'utf8'));
    for (const st of Object.values(s.fetchState.reports)) for (const k of Object.keys(st)) st[k].at = '2026-10-01T00:00:00.000Z';
    fs.writeFileSync(path.join(dir2, 'kr.json'), JSON.stringify(s));
    const failing = fakeDart({ failWith: 'HTTP 500 (nicht wiederholbar)' });
    const { r: r2, logs: logs2 } = await run(dir2, failing);
    assert.ok(failing.calls.filter((c) => c.startsWith('fnltt')).length >= 4, 'report calls were made: ' + failing.calls.length);
    assert.equal(r2.exitCode, 1, 'failures above 20 % of the calls: red');
    for (const l of logs2) assert.ok(!l.includes(FAKE_KEY), 'key in a log line: ' + l);
    assert.ok(!fs.readFileSync(path.join(dir2, 'kr.json'), 'utf8').includes(FAKE_KEY));
  });

  await t('fake key is absent from stdout, stderr, store and report on success and failures', async () => {
    const key = crypto.randomBytes(20).toString('hex');
    const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
    const originalOut = process.stdout.write, originalErr = process.stderr.write;
    let output = '';
    process.stdout.write = function (chunk) { output += String(chunk); return true; };
    process.stderr.write = function (chunk) { output += String(chunk); return true; };
    const prior = process.env.OPENDART_API_KEY, priorOld = process.env.OPENDART_KEY;
    process.env.OPENDART_API_KEY = key;
    process.env.OPENDART_KEY = key;
    try {
      const base = { argv: [], key, minListedCodes: 1, boardDir: path.join(dir, 'board', '2026-12-18'), pauseMs: 0,
        now: () => new Date('2026-12-19T13:00:00Z') };
      const call = (name, getBuffer, getJson) => F.main({ ...base, liveStore: path.join(dir, name + '.json'), getBuffer, getJson });
      const goodJson = async (u) => new URL(u).pathname.endsWith('company.json') ? { status: '000', acc_mt: '03' } : { status: '013' };
      await call('success', async () => corpZip, goodJson);
      await call('network', async (u) => { throw new Error('network ' + u + ' ' + key); }, goodJson);
      await call('http', async () => corpZip, async (u) => ({ status: '900', message: 'HTTP 500 ' + u + ' ' + key }));
      await call('badzip', async () => Buffer.from('PKbadzip'), goodJson);
      const report = path.join(dir, 'report.json');
      R.main(['--store=' + path.join(dir, 'success.json'), '--board-dir=' + path.join(dir, 'board', '2026-12-18'), '--out=' + report]);
      const D = require('../discovery/opendart-kr.js');
      await D.fetchOpenDartKr({ key, getBufferFn: async (u) => { throw new Error('network ' + u + ' ' + key); } });
      await D.fetchOpenDartKr({ key, getBufferFn: async () => Buffer.from('PKbadzip') });
      const B = require('../scripts/build-krannual.js');
      await B.main({ out: path.join(dir, 'annual.json'), kr: { '000660.KS': '00164779' },
        getJSON: async (u) => { throw new Error('HTTP 500 ' + u + ' ' + key); } }).catch((e) => { console.error(K.redactKey(e.message, key)); });
      assert.ok(!output.includes(key), 'key reached stdout or stderr');
      for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) {
        assert.ok(!fs.readFileSync(path.join(dir, name), 'utf8').includes(key), 'key reached ' + name);
      }
    } finally {
      process.stdout.write = originalOut;
      process.stderr.write = originalErr;
      if (prior === undefined) delete process.env.OPENDART_API_KEY; else process.env.OPENDART_API_KEY = prior;
      if (priorOld === undefined) delete process.env.OPENDART_KEY; else process.env.OPENDART_KEY = priorOld;
    }
  });

  await t('fetch: no key -> skipped, nothing written; --store-out leaves the base file untouched', async () => {
    const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
    const r0 = await F.main({ argv: [], key: '', liveStore: path.join(dir, 'kr.json'), log: () => {} });
    assert.equal(r0.skipped, true);
    assert.equal(fs.existsSync(path.join(dir, 'kr.json')), false);
    const out = path.join(dir, 'branch', 'kr.json');
    const { r } = await run(dir, fakeDart(), { storeOut: out });
    assert.equal(r.outFile, out);
    assert.ok(fs.existsSync(out));
    assert.equal(fs.existsSync(path.join(dir, 'kr.json')), false);
  });

  await t('fetch: a key that is not 40 letters or digits is refused before any call; messages stay on one line', async () => {
    const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
    const d = fakeDart();
    const logs = [];
    const r = await F.main({ argv: [], minListedCodes: 1, key: FAKE_KEY.slice(0, 39) + '\n', liveStore: path.join(dir, 'kr.json'), boardDir: path.join(dir, 'board', '2026-12-18'),
      log: (m) => logs.push(m), getJson: d.getJson, getBuffer: d.getBuffer });
    assert.equal(r.exitCode, 1);
    assert.equal(d.calls.length, 0, 'no call with a malformed key');
    assert.ok(!logs.join('').includes(FAKE_KEY.slice(0, 39)));
    const r2 = await F.main({ argv: [], minListedCodes: 1, key: ' ' + FAKE_KEY + '\n', liveStore: path.join(dir, 'kr.json'), boardDir: path.join(dir, 'board', '2026-12-18'), pauseMs: 0,
      now: () => new Date('2026-12-19T13:00:00Z'), log: (m) => logs.push(m), getJson: async (u) => ({ status: '013', message: 'line one\n::error::injected' }), getBuffer: d.getBuffer });
    assert.equal(r2.badKey, undefined, 'surrounding whitespace is trimmed');
    assert.ok(logs.every((l) => !/[\r\n]/.test(l)), 'every logged message is one line');
  });

  await t('fetch: the time budget stops asking and still writes; checkpoints write every 100 calls', async () => {
    const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
    const d = fakeDart();
    let t0 = 0; const clock = () => (t0 += 1000);          // every clock read is one second later
    const out = path.join(dir, 'out', 'kr.json');
    const logs = [];
    const r = await F.main({ argv: ['--max-minutes=0.05'], minListedCodes: 1, key: FAKE_KEY, liveStore: path.join(dir, 'kr.json'), storeOut: out,
      boardDir: path.join(dir, 'board', '2026-12-18'), pauseMs: 0, now: () => new Date('2026-12-19T13:00:00Z'), clock,
      log: (m) => logs.push(m), getJson: d.getJson, getBuffer: d.getBuffer });
    assert.equal(r.timeUp, true, 'three seconds of budget end the run early');
    assert.equal(r.exitCode, 0);
    const st = JSON.parse(fs.readFileSync(out, 'utf8'));
    const src = Object.values(st.sources)[0];
    assert.equal(src.stopped, 'time budget');
    assert.ok(!src.checkpoint, 'the final write replaces the checkpoint mark');
    assert.match(logs.join('\n'), /time budget of 0.05 min used up/);
    assert.ok(!logs.join('').includes(FAKE_KEY));
    // checkpoint: with a write every 2 calls the store is on disk, marked as a checkpoint, before the run ends
    const out2 = path.join(dir, 'out2', 'kr.json');
    const seen = [];
    const r2 = await F.main({ argv: [], minListedCodes: 1, key: FAKE_KEY, liveStore: path.join(dir, 'kr.json'), storeOut: out2, checkpointCalls: 2,
      boardDir: path.join(dir, 'board', '2026-12-18'), pauseMs: 0, now: () => new Date('2026-12-19T13:00:00Z'),
      log: (m) => { if (/checkpoint/.test(m)) seen.push(JSON.parse(fs.readFileSync(out2, 'utf8'))); }, getJson: fakeDart().getJson, getBuffer: d.getBuffer });
    assert.ok(seen.length >= 1, 'at least one checkpoint written');
    assert.equal(Object.values(seen[0].sources)[0].checkpoint, true);
    assert.ok(Object.keys(seen[0].companies).length >= 1, 'the checkpoint holds the work done so far');
    assert.equal(r2.exitCode, 0);
    assert.ok(!Object.values(JSON.parse(fs.readFileSync(out2, 'utf8')).sources)[0].checkpoint);
  });

  await t('P2-1: a 2000-code list mapping only three of six board tickers is retried the next day', async () => {
    const dir = tmp(), day = path.join(dir, 'board', '2026-12-18');
    const tickers = Array.from({ length: 6 }, (_, i) => String(110000 + i * 10000) + '.KS');
    boardDay(day, tickers.map((ticker) => ({ ticker, pit: null })));
    const rows = Array.from({ length: 2000 }, (_, i) => [String(10000000 + i), 'firm' + i, String(700000 + i)]);
    for (let i = 0; i < 3; i++) rows[i][2] = tickers[i].slice(0, 6);
    const zip = zipOf('CORPCODE.xml', corpXml(rows));
    let downloads = 0;
    const opts = (date) => ({ argv: [], key: FAKE_KEY, cap: 1, liveStore: path.join(dir, 'kr.json'), boardDir: day, pauseMs: 0,
      now: () => new Date(date), log: () => {}, getBuffer: async () => { downloads++; return zip; }, getJson: async () => { throw new Error('company lookup must wait for the next run'); } });
    const first = await F.main(opts('2026-12-19T13:00:00Z'));
    assert.equal(first.exitCode, 0);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'kr.json'), 'utf8'));
    assert.equal(Object.keys(saved.tickers).length, 3);
    assert.equal(saved.fetchState.unmapped.length, 3);
    assert.equal(saved.fetchState.corpCodeAt, undefined);
    await F.main(opts('2026-12-20T13:00:00Z'));
    assert.equal(downloads, 2, 'the partial list cannot suppress tomorrow\'s download');
  });

  await t('P2-2: 100 company lookups are durable before the 101st response', async () => {
    const dir = tmp(), day = path.join(dir, 'board', '2026-12-18'), file = path.join(dir, 'kr.json');
    const codes = Array.from({ length: 101 }, (_, i) => String(100000 + i));
    boardDay(day, codes.map((code) => ({ ticker: code + '.KS', pit: null })));
    const tickers = Object.fromEntries(codes.map((code, i) => [code + '.KS', { corpCode: String(10000000 + i), name: 'firm' + i, mapping: 'direct' }]));
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, market: 'KR', currency: 'KRW', unit: 'won', tickers,
      fetchState: { corpCodeAt: '2026-12-19T00:00:00Z', reports: {} }, sources: {}, companies: {} }));
    let answered = 0, beforeLast = null;
    const result = await F.main({ argv: [], key: FAKE_KEY, cap: 101, liveStore: file, boardDir: day, pauseMs: 0,
      now: () => new Date('2026-12-19T13:00:00Z'), log: () => {},
      getJson: async () => { if (++answered === 101) beforeLast = JSON.parse(fs.readFileSync(file, 'utf8')); return { status: '000', acc_mt: '03' }; },
      getBuffer: async () => { throw new Error('complete mapping must stay cached'); } });
    assert.equal(result.exitCode, 0);
    assert.equal(answered, 101);
    assert.equal(Object.keys(beforeLast.companies).length, 100, 'the first 100 responses are saved before response 101');
    assert.equal(Object.values(beforeLast.sources)[0].checkpoint, true);
    assert.equal(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).companies).length, 101);
  });

  await t('Codex review 19.12. P1: no hidden disagreement and no Q4 from an unconfirmed 9M', () => {
    const ob = (basis, value, ytd) => [{ basis, account: 'ifrs-full_Revenue', sjDiv: 'IS', value, ytd, confirmedBy: [] }];
    const pit = (vals, ends) => ({ revenueQ: vals, revenueQEnds: ends, reportingCurrencyOriginal: 'KRW', fxRateApplied: 1 });
    const one = (reports, vals, ends) => R.compare({ tickers: { '000660.KS': { corpCode: 'A' } }, companies: { A: { accMt: '12', reports } } },
      new Map([['000660.KS', { board: 's', pit: pit(vals, ends) }]]), 0.01).summary;
    // P1-1: Q3 withheld for a broken chain -> Q4 is a gap too, never an agreeing derived value
    const p11 = { '2025-11013': ob('CFS', 100, 100), '2025-11012': ob('CFS', 100, 200), '2025-11014': ob('CFS', 100, 450), '2025-11011': ob('CFS', 500, null) };
    assert.equal(K.singleQuarters({ accMt: '12', reports: p11 })['2025-12-31'].gap, 'q3-ytd-chain-differs');
    assert.equal(one(p11, [50], ['2025-12-31']).categories.agree, undefined);
    // P1-2: a zero first quarter; the half year's three months equal its year to date and the chain holds -> compared
    const p12 = { '2026-11013': ob('CFS', 0, 0), '2026-11012': ob('CFS', 100, 100) };
    assert.equal(K.singleQuarters({ accMt: '12', reports: p12 })['2026-06-30'].value, 100);
    const s12 = one(p12, [0, 120], ['2026-03-31', '2026-06-30']);
    assert.equal(s12.categories.disagree, 1, '120 against 100 is a disagreement, not hidden');
    // P1-3: a separate Q1 is no link for a consolidated half year: the printed CFS quarter is compared
    const p13 = { '2026-11013': ob('OFS', 40, 40), '2026-11012': ob('CFS', 50, 150) };
    assert.equal(K.singleQuarters({ accMt: '12', reports: p13 })['2026-06-30'].value, 50);
    assert.equal(one(p13, [40, 500], ['2026-03-31', '2026-06-30']).categories.disagree, 1);
    // without a link the cumulative check still withholds a half year that printed its year to date
    assert.equal(K.singleQuarters({ accMt: '12', reports: { '2026-11012': ob('CFS', 150, 150) } })['2026-06-30'].gap, 'three-month-equals-ytd');
  });

  await t('Codex review 19.12. P2: a near-empty corpCode list fails, ten failed reports in a row stop, a foreign answer is not stored', async () => {
    const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
    // P2-1: default minimum of listed codes; the fake list has three -> failure, no corpCodeAt, exit 1
    const d = fakeDart();
    const r1 = await F.main({ argv: [], key: FAKE_KEY, liveStore: path.join(dir, 'kr.json'), boardDir: path.join(dir, 'board', '2026-12-18'), pauseMs: 0,
      now: () => new Date('2026-12-19T13:00:00Z'), log: () => {}, getJson: d.getJson, getBuffer: d.getBuffer });
    assert.equal(r1.exitCode, 1);
    const s1 = fs.existsSync(path.join(dir, 'kr.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'kr.json'), 'utf8')) : { fetchState: {} };
    assert.equal(s1.fetchState.corpCodeAt, undefined, 'a broken list is not remembered as a successful download');
    // P2-2: status 900 on every report answer -> stops as "too many failed calls" with exit 1
    const dir2 = tmp(); board(path.join(dir2, 'board', '2026-12-18'));
    const d2 = fakeDart({ statusFor: (ep) => (ep === 'fnlttSinglAcntAll.json' ? '900' : null) });
    const r2 = await F.main({ argv: [], minListedCodes: 1, key: FAKE_KEY, liveStore: path.join(dir2, 'kr.json'), boardDir: path.join(dir2, 'board', '2026-12-18'), pauseMs: 0,
      now: () => new Date('2026-12-19T13:00:00Z'), log: () => {}, getJson: d2.getJson, getBuffer: d2.getBuffer });
    assert.equal(r2.exitCode, 1);
    assert.match(r2.stop.reason, /too many failed calls/);
    // P2-3: the answer of another report (hynix half year for a Q3 question) is a failure, not a stored quarter
    const dir3 = tmp(); board(path.join(dir3, 'board', '2026-12-18'));
    const d3 = fakeDart();
    const wrong = async (u) => {
      const q = new URL(u).searchParams;
      if (q.get('corp_code') === '00164779' && q.get('reprt_code') === '11014') return fx('hynix-2026-11012-cfs');
      return d3.getJson(u);
    };
    const r3 = await F.main({ argv: [], minListedCodes: 1, key: FAKE_KEY, liveStore: path.join(dir3, 'kr.json'), boardDir: path.join(dir3, 'board', '2026-12-18'), pauseMs: 0,
      now: () => new Date('2026-12-19T13:00:00Z'), log: () => {}, getJson: wrong, getBuffer: d3.getBuffer });
    assert.ok(r3.failures >= 1);
    const s3 = JSON.parse(fs.readFileSync(path.join(dir3, 'kr.json'), 'utf8'));
    assert.equal((s3.companies['00164779'].reports['2026-11014'] || []).length, 0, 'nothing stored under the wrong report');
    assert.equal(s3.fetchState.reports['00164779']['2026-11014'].status, 'fail');
  });

  await t('Codex review 19.12. round 2: unusable code list, corpCode limit status, empty answer, limit stop visible', async () => {
    const opts = (dir, extra) => ({ argv: [], key: FAKE_KEY, liveStore: path.join(dir, 'kr.json'), boardDir: path.join(dir, 'board', '2026-12-18'), pauseMs: 0,
      now: () => new Date('2026-12-19T13:00:00Z'), ...extra });
    // P2-1: a big list that maps none of six board tickers is not used and not remembered
    const dirA = tmp();
    boardDay(path.join(dirA, 'board', '2026-12-18'), ['100000', '200000', '300000', '400000', '500000', '600000'].map((c) => ({ ticker: c + '.KS', pit: null })));
    const other = zipOf('CORPCODE.xml', corpXml(Array.from({ length: 30 }, (_, i) => [String(10000000 + i), 'x' + i, String(700000 + i)])));
    const rA = await F.main(opts(dirA, { minListedCodes: 1, log: () => {}, getJson: fakeDart().getJson, getBuffer: async () => other }));
    assert.equal(rA.exitCode, 1);
    const sA = fs.existsSync(path.join(dirA, 'kr.json')) ? JSON.parse(fs.readFileSync(path.join(dirA, 'kr.json'), 'utf8')) : { tickers: {}, fetchState: {} };
    assert.equal(sA.fetchState.corpCodeAt, undefined);
    assert.deepEqual(sA.tickers, {});
    // P2-2: corpCode.xml answers the limit status as XML -> quota stop, no further request, exit 0 with a warning line
    const dirB = tmp(); board(path.join(dirB, 'board', '2026-12-18'));
    const dB = fakeDart(); const logsB = [];
    const rB = await F.main(opts(dirB, { minListedCodes: 1, log: (m) => logsB.push(m), getJson: dB.getJson,
      getBuffer: async () => Buffer.from('<?xml version="1.0" encoding="UTF-8"?><result><status>020</status><message>요청 제한을 초과하였습니다.</message></result>') }));
    assert.equal(rB.exitCode, 0);
    assert.match(rB.stop.reason, /020/);
    assert.equal(dB.calls.length, 0, 'no JSON request after the limit');
    assert.ok(logsB.some((l) => l.startsWith('::warning::kr-dart stopped early')));
    // P2-5: status 000 with an empty list is a failure, not a read report
    const dirC = tmp(); board(path.join(dirC, 'board', '2026-12-18'));
    const dC = fakeDart();
    const rC = await F.main(opts(dirC, { minListedCodes: 1, log: () => {}, getBuffer: dC.getBuffer,
      getJson: async (u) => (new URL(u).pathname.endsWith('fnlttSinglAcntAll.json') ? { status: '000', list: [] } : dC.getJson(u)) }));
    assert.ok(rC.failures >= 1);
    const sC = JSON.parse(fs.readFileSync(path.join(dirC, 'kr.json'), 'utf8'));
    assert.equal((sC.companies['00164779'].reports['2026-11014'] || []).length, 0);
    assert.equal(sC.fetchState.reports['00164779']['2026-11014'].status, 'fail');
  });

  await t('fetch: append-only, a changed number is a new observation, the old one stays', async () => {
    const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
    await run(dir, fakeDart());
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'kr.json'), 'utf8'));
    // make the stored 2026-11014 re-read due (31 days old) and let the source restate it
    s.fetchState.reports['00164779']['2026-11014'].at = '2026-11-15T00:00:00.000Z';
    fs.writeFileSync(path.join(dir, 'kr.json'), JSON.stringify(s));
    const d = fakeDart();
    const orig = d.getJson;
    d.getJson = async (u) => {
      const a = await orig(u);
      if (u.includes('reprt_code=11014') && u.includes('00164779') && a.list) return { ...a, list: a.list.map((x) => (x.account_id === 'ifrs-full_Revenue' ? { ...x, thstrm_amount: '104,615,484,000,000' } : x)) };
      return a;
    };
    await run(dir, d);
    const list = JSON.parse(fs.readFileSync(path.join(dir, 'kr.json'), 'utf8')).companies['00164779'].reports['2026-11014'];
    assert.deepEqual(list.map((x) => x.value), [104615483000000, 104615484000000]);
    assert.throws(() => require('../lib/exchange-quarter-store.js').assertAppendOnly(
      { sources: {}, companies: { a: { reports: { k: [{ value: 1, confirmedBy: [] }] } } } },
      { sources: {}, companies: { a: { reports: { k: [] } } } }), /observation removed/);
  });

  await t('round 6: an unreadable amount is a named gap, no failed call, three daily retries, then the 30 day rule', async () => {
    const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
    // one run n days after the first, started a little earlier in the day; 'reset' = the request for this report fails
    const onDay = async (n, amount = '12a') => {
      const d = fakeDart(); const orig = d.getJson;
      d.getJson = async (u) => {
        const a = await orig(u);
        if (!(u.includes('reprt_code=11014') && u.includes('00164779'))) return a;
        if (amount === 'reset') throw new Error('reset');
        return a.list ? { ...a, list: a.list.map((x) => (x.account_id === 'ifrs-full_Revenue' ? { ...x, thstrm_amount: amount } : x)) } : a;
      };
      const { r, logs } = await run(dir, d, { now: () => new Date(Date.parse('2026-12-19T13:00:00Z') + n * 86400000 - (n ? 900000 : 0)) });
      return { r, logs, asked: d.calls.some((c) => c.includes('00164779 2026-11014')) };
    };
    const stored = () => JSON.parse(fs.readFileSync(path.join(dir, 'kr.json'), 'utf8')).companies['00164779'].reports['2026-11014'];
    const first = await onDay(0);
    assert.deepEqual([first.r.exitCode, first.r.failures], [0, 0]);
    assert.ok(first.logs.some((l) => l.startsWith('::warning::') && /unparseable/.test(l)), 'named in the log');
    assert.deepEqual([stored().length, stored()[0].gap, stored()[0].value], [1, 'amount-unreadable', undefined]);
    const retry1 = await onDay(1);
    assert.deepEqual([retry1.asked, retry1.r.failures, retry1.r.exitCode], [true, 0, 0], 'retry 1 the next day, no failed call');
    assert.equal((await onDay(2, 'reset')).asked, true, 'retry 2, the request fails');
    assert.equal((await onDay(3)).asked, true, 'retry 2 again after the failed request: a failure does not use up or reset the count');
    assert.equal((await onDay(4)).asked, true, 'retry 3');
    assert.equal((await onDay(5)).asked, false, 'three retries used up');
    assert.equal((await onDay(20)).asked, false);
    assert.equal(stored()[0].gap, 'amount-unreadable', 'still a named gap');
    assert.equal((await onDay(35)).asked, true, '30 days after the last read');
    assert.equal((await onDay(36)).asked, false, 'no new round of daily retries');
    assert.equal((await onDay(66, '104,615,483,000,000')).asked, true);
    assert.equal(stored().at(-1).value, 104615483000000, 'a corrected filing is read');
  });

  await t('round 6: a failed report is asked again the next day although the run starts a little earlier', async () => {
    const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
    const d = fakeDart(); const orig = d.getJson;
    d.getJson = async (u) => { if (u.includes('reprt_code=11014') && u.includes('00164779')) throw new Error('reset'); return orig(u); };
    await run(dir, d);
    const next = fakeDart();
    await run(dir, next, { now: () => new Date('2026-12-20T12:45:00Z') });
    assert.ok(next.calls.some((c) => c.includes('00164779 2026-11014')));
  });

  await t('round 6: the write path really runs the key check and the append-only check; the cap holds in the report queue', async () => {
    const S = require('../lib/exchange-quarter-store.js');
    for (const [mod, name] of [[K, 'assertNoKey'], [S, 'assertAppendOnly']]) {
      const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
      const real = mod[name];
      mod[name] = () => { throw new Error('guard ' + name); };
      try { await assert.rejects(run(dir, fakeDart()), new RegExp('guard ' + name)); } finally { mod[name] = real; }
      assert.ok(!fs.existsSync(path.join(dir, 'kr.json')), name + ' runs before the write');
    }
    const dir = tmp(); board(path.join(dir, 'board', '2026-12-18'));
    const d = fakeDart();
    const { r } = await run(dir, d, { cap: 6 });
    assert.ok(d.calls.some((c) => c.startsWith('fnlttSinglAcntAll')), 'the cap is reached inside the report queue');
    assert.deepEqual([d.calls.length, r.calls], [6, 6]);
  });

  // ── comparison report ────────────────────────────────────────────────────────────────────────────────────
  await t('report: firm level, both directions, categories outside the rate, DART newer than board', () => {
    const o = (value, ytd, account = 'ifrs-full_Revenue') => [{ basis: 'CFS', account, sjDiv: 'IS', value, ytd, confirmedBy: [] }];
    const store = {
      tickers: { '000660.KS': { corpCode: 'A' }, '005930.KS': { corpCode: 'B' }, '005935.KS': { corpCode: 'B', mapping: 'preferred-via-common' },
        '100000.KQ': { corpCode: 'C' }, '200000.KQ': { corpCode: 'D' }, '300000.KQ': { corpCode: 'E' } },
      companies: {
        A: { accMt: '12', reports: { '2026-11014': o(1000, 3000), '2026-11012': o(1000, 2000), '2026-11013': o(1000, 1000) } },
        B: { accMt: '12', reports: { '2026-11014': o(500, 1500) } },
        C: { accMt: '06', reports: {} },
        D: { accMt: '12', reports: { '2026-11014': o(7, 21) } },
        E: { accMt: '12', reports: { '2026-11014': [{ basis: 'CFS', gap: 'no-revenue-line', confirmedBy: [] }] } },
      },
    };
    const pit = (vals, ends, fxr = 0.001) => ({ revenueQ: vals, revenueQEnds: ends, reportingCurrencyOriginal: 'KRW', fxRateApplied: fxr });
    const rows = new Map([
      ['000660.KS', { board: 's', pit: pit([1.005, 1], ['2026-06-30', '2026-03-31']) }],          // agree within 1 %, DART has a newer Q3
      ['005930.KS', { board: 's', pit: pit([0.5], ['2026-09-30']) }],                                // agree
      ['005935.KS', { board: 's', pit: pit([0.6], ['2026-09-30']) }],                                // the preferred share disagrees -> firm B disagrees
      ['100000.KQ', { board: 's', pit: pit([1], ['2026-09-30']) }],
      ['200000.KQ', { board: 'financials', pit: pit([0.007], ['2026-09-30']) }],
      ['300000.KQ', { board: 's', pit: pit([1], ['2026-09-30']) }],
      ['999990.KQ', { board: 's', pit: pit([1], ['2026-09-30']) }],
    ]);
    const { summary: s, firms } = R.compare(store, rows, 0.01);
    assert.equal(s.boardTickers, 7);
    assert.equal(s.boardFirms, 6, 'common and preferred share are one firm');
    assert.deepEqual(s.categories, { agree: 1, disagree: 1, 'non-december-fy': 1, 'financials-board': 1, 'not-compared': 1, unmatched: 1 });
    assert.deepEqual([s.comparedFirms, s.agreementRate, s.disagreementRate, s.notInRate], [2, 0.5, 0.5, 4]);
    assert.deepEqual([s.coverageBaseFirms, s.boardCoverage], [4, 0.5]);
    assert.equal(s.passesThreshold, null, 'two of four board firms is below the 80 % coverage: not judged');
    rows.delete('999990.KQ');   // from here on without the unmapped firm
    // E gets a comparable quarter: 3 of 3 covered, 2 of 3 agree = 0.67 < 0.70 -> judged and not passed; all agree -> passed
    const covered = JSON.parse(JSON.stringify(store));
    covered.companies.E.reports['2026-11014'] = o(1000, 3000);
    assert.equal(R.compare(covered, rows, 0.01).summary.passesThreshold, false);
    const agreeing = new Map(rows); agreeing.set('005935.KS', { board: 's', pit: pit([0.5], ['2026-09-30']) });
    assert.equal(R.compare(covered, agreeing, 0.01).summary.passesThreshold, true);
    assert.equal(s.firmsWhereDartIsNewer, 1);
    assert.equal(firms.find((f) => f.corpCode === 'E').reason, 'no quarter with a value on both sides');
    assert.equal(s.quarterCells['dart-gap'], 1);
    const bad = R.compareTicker({ revenueQ: [1], revenueQEnds: ['2026-09-30'], reportingCurrencyOriginal: 'USD', fxRateApplied: 1 }, {}, 0.01);
    assert.match(bad.boardError, /not KRW/);
  });

  // ── round 5 (review of 8b5b3672): a year-to-date contradiction anywhere in a year, coverage, workflow ──────────
  const ob5 = (value, ytd, basis = 'CFS') => [{ basis, account: 'ifrs-full_Revenue', sjDiv: 'IS', value, ytd, confirmedBy: [] }];
  const yr = (q1, h1, q3, fy) => Object.fromEntries([['2025-11013', q1], ['2025-11012', h1], ['2025-11014', q3], ['2025-11011', fy]].filter(([, v]) => v));
  const quartersOf = (reports) => K.singleQuarters({ accMt: '12', reports });
  const ENDS = ['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31'];
  const shown = (reports) => ENDS.map((e) => { const c = quartersOf(reports)[e]; return !c ? 'absent' : c.computed !== undefined ? 'computed ' + c.computed : c.gap || c.value; });
  const onBoard = (reports, vals, ends) => R.compare({ tickers: { '000660.KS': { corpCode: 'A' } }, companies: { A: { accMt: '12', reports } } },
    new Map([['000660.KS', { board: 's', pit: { revenueQ: vals, revenueQEnds: ends, reportingCurrencyOriginal: 'KRW', fxRateApplied: 1 } }]]), 0.01);
  const review = yr(ob5(100, 100), ob5(100, 250), ob5(100, 350), ob5(450, null));

  await t('R5 P1-2: the half year contradicts Q1 -> no later quarter, no Q4, and the year never counts as agreement', () => {
    assert.deepEqual(shown(review), [100, 'ytd-chain-differs', 'earlier-ytd-chain-differs', 'year-chain-contradiction']);
    for (const [vals, ends] of [[[100], ['2025-12-31']], [[100], ['2025-03-31']], [[100, 100, 100, 100], ENDS]]) {
      const { summary } = onBoard(review, vals, ends);
      assert.equal(summary.categories.agree, undefined, 'agreement from a contradicted year: ' + ends.join(' '));
      assert.notEqual(summary.passesThreshold, true);
      assert.equal(summary.firmsWithContradictedYear, 1);
    }
    const differs = onBoard(review, [999], ['2025-03-31']).summary;
    assert.equal(differs.categories.disagree, undefined, 'outside the rate in both directions');
    assert.equal(differs.quarterCells['contradicted-year-differs'], 1, 'a difference is still shown');
    assert.equal(differs.agreementRate, null);
    assert.equal(onBoard(review, [100], ['2024-12-31']).summary.firmsWhereDartIsNewer, 0, 'a contradicted year is no newer figure');
  });

  await t('round 6: an annual figure below the nine months marks the whole year', () => {
    const low = yr(ob5(100, 100), ob5(100, 200), ob5(100, 300), ob5(250, null));
    assert.deepEqual(shown(low), [100, 100, 100, 'negative-derived-q4']);
    const s = onBoard(low, [100, 100, 100], ENDS.slice(0, 3)).summary;
    assert.deepEqual([s.categories.agree, s.firmsWithContradictedYear], [undefined, 1]);
  });

  await t('round 6: a mapped firm without any report is not-fetched and stays in the coverage base', () => {
    const rows = new Map(['110000.KS', '120000.KS'].map((k) => [k, { board: 's', pit: { revenueQ: [100], revenueQEnds: ['2026-03-31'], reportingCurrencyOriginal: 'KRW', fxRateApplied: 1 } }]));
    const store = { tickers: { '110000.KS': { corpCode: 'A', name: 'a' }, '120000.KS': { corpCode: 'B', name: 'b' } },
      companies: { A: { accMt: '12', reports: { '2026-11013': ob5(100, 100) } }, B: { accMt: '12', reports: {} } } };
    for (const without of [false, true]) {
      if (without) delete store.companies.B;
      const s = R.compare(store, rows).summary;
      assert.deepEqual([s.categories['not-fetched'], s.namedNotCompared['not-fetched'][0], s.coverageBaseFirms, s.boardCoverage, s.passesThreshold], [1, 'b', 2, 0.5, null]);
    }
    assert.equal(R.MIN_COVERAGE, 0.80);
    assert.equal(R.compare({ tickers: {}, companies: {} }, rows).summary.tolerance, 0.01);
  });

  await t('round 6: the report step fails when the report crashes behind tee', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'kr-dart-quarters.yml'), 'utf8');
    const step = wf.slice(wf.indexOf('- name: Compare with the board'), wf.indexOf('- name: Upload store and report'));
    assert.ok(step.indexOf('set -o pipefail') > 0 && step.indexOf('set -o pipefail') < step.indexOf('| tee'));
  });

  await t('R5 P1-2 mirrored: contradiction in Q1 itself, in Q3 only, by a later restatement', () => {
    assert.deepEqual(shown(yr(ob5(100, 90), ob5(100, 190), ob5(100, 290), ob5(400, null))),
      ['ytd-chain-differs', 'earlier-ytd-chain-differs', 'earlier-ytd-chain-differs', 'year-chain-contradiction']);
    const q3Only = yr(ob5(100, 100), ob5(100, 200), ob5(100, 350), ob5(450, null));
    assert.deepEqual(shown(q3Only), [100, 100, 'ytd-chain-differs', 'q3-ytd-chain-differs']);
    assert.equal(onBoard(q3Only, [100, 100], ['2025-03-31', '2025-06-30']).summary.categories.agree, undefined);
    const restated = (values) => yr(values.map((v) => ob5(v, v)[0]), ob5(100, 200), ob5(100, 300), ob5(400, null));
    assert.deepEqual(shown(restated([90, 100])), [100, 100, 100, 'computed 100'], 'the newest observation closes the chain');
    assert.deepEqual(shown(restated([100, 90])), [90, 'ytd-chain-differs', 'earlier-ytd-chain-differs', 'year-chain-contradiction']);
    // an unconfirmed Q4 is compared with nothing, whatever the board shows
    const sound = yr(ob5(100, 100), ob5(100, 200), ob5(100, 300), ob5(400, null));
    for (const v of [100, 999]) {
      const { summary } = onBoard(sound, [v], ['2025-12-31']);
      assert.deepEqual([summary.quarterCells, summary.comparedFirms], [{ 'q4-unconfirmed': 1 }, 0]);
    }
    // a contradiction stays inside its year
    const two = { ...review, '2026-11013': ob5(7, 7) };
    assert.equal(onBoard(two, [7], ['2026-03-31']).summary.categories.agree, 1);
  });

  await t('R5 P1-2: Q4 only from a chain that was really checked (missing report, other basis, missing ytd, zero quarters)', () => {
    const q4 = (reports) => shown(reports)[3];
    const q1 = ob5(100, 100), h1 = ob5(100, 200), q3 = ob5(100, 300), fy = ob5(400, null);
    assert.equal(q4(yr(q1, h1, q3, fy)), 'computed 100');
    assert.equal(q4(yr(null, h1, q3, fy)), 'no-q1-report', 'without Q1 a restatement like the review example is invisible');
    assert.equal(q4(yr(null, ob5(100, 250), ob5(100, 350), ob5(450, null))), 'no-q1-report');
    assert.equal(q4(yr(q1, null, q3, fy)), 'no-half-year-report');
    assert.equal(q4(yr(ob5(100, 100, 'OFS'), h1, q3, fy)), 'q1-h1-chain-unchecked');
    assert.equal(q4(yr(q1, ob5(100, 200, 'OFS'), q3, fy)), 'q1-h1-chain-unchecked');
    assert.equal(q4(yr(q1, ob5(100, null), q3, fy)), 'q1-h1-chain-unchecked');
    assert.equal(q4(yr(q1, ob5(null, 200), q3, fy)), 'q1-h1-chain-unchecked');
    assert.equal(q4(yr(q1, [{ basis: 'CFS', gap: 'no-revenue-line', confirmedBy: [] }], q3, fy)), 'q1-h1-chain-unchecked');
    assert.equal(q4(yr(q1, h1, ob5(100, 300, 'OFS'), ob5(400, null, 'OFS'))), 'h1-q3-chain-unchecked');
    assert.equal(q4(yr(q1, h1, ob5(100, null), fy)), 'q3-no-year-to-date');
    // a half-year or Q3 amount without a year to date may be the sum so far; a first quarter is its own
    assert.deepEqual(shown(yr(ob5(10, null), ob5(25, null), ob5(38, null), ob5(50, null))), [10, 'no-year-to-date', 'no-year-to-date', 'q3-no-year-to-date']);
    assert.equal(q4(yr(q1, h1, ob5(null, 300), fy)), 'q3-empty-quarter-amount');
    assert.equal(q4(yr(ob5(100, null), h1, q3, fy)), 'computed 100', 'a first quarter without year to date is its own year to date');
    assert.deepEqual(shown(yr(ob5(0, 0), h1.map((o) => ({ ...o, ytd: 100 })), ob5(100, 200), ob5(300, null))), [0, 100, 100, 'computed 100'], 'zero first quarter');
    assert.deepEqual(shown(yr(q1, h1, ob5(0, 200), fy)), [100, 100, 0, 'computed 200'], 'zero third quarter');
  });

  await t('R5: the window asks the whole chain (Q1, half year, Q3) of every year whose annual report is in it', () => {
    const keys = K.reportWindow('2026-12-22', 6, 20);
    for (const code of ['11013', '11012', '11014', '11011']) assert.ok(keys.includes('2025-' + code), '2025-' + code);
    assert.equal(new Set(keys).size, keys.length);
  });

  await t('R5 P2-1: unmapped and not-fetched board firms stay in the coverage that decides the threshold', () => {
    const rows = new Map(Array.from({ length: 6 }, (_, i) => [`${110000 + i * 10000}.KS`, { board: 's', pit: { revenueQ: [100], revenueQEnds: ['2026-03-31'], reportingCurrencyOriginal: 'KRW', fxRateApplied: 1 } }]));
    const ids = [...rows.keys()];
    const store = { tickers: {}, companies: {} };
    ids.slice(0, 3).forEach((tk, i) => { store.tickers[tk] = { corpCode: 'C' + i, name: 'n' + i }; store.companies['C' + i] = { accMt: '12', reports: { '2026-11013': ob5(100, 100) } }; });
    const s = R.compare(store, rows).summary;
    assert.deepEqual([s.comparedFirms, s.coverageBaseFirms, s.boardCoverage, s.passesThreshold], [3, 6, 0.5, null]);
    assert.deepEqual(s.namedNotCompared.unmatched, ids.slice(3));
    // outside the base, but named: a financials-board firm (mapped or not) and a fiscal year that does not end in December
    rows.get(ids[3]).board = 'financials';
    rows.get(ids[2]).board = 'financials';
    store.companies.C1.accMt = '03';
    const o = R.compare(store, rows).summary;
    assert.deepEqual([o.comparedFirms, o.coverageBaseFirms, o.boardCoverage], [1, 3, 0.3333]);
    assert.deepEqual(o.namedOutside, { 'financials-board': ['n2', ids[3]], 'non-december-fy': ['n1'] });
    // mapped means mapped to a corp_code, whatever the category: the unmapped financials-board firm is not matched
    assert.deepEqual([o.matchedFirms, o.unmatchedFirms], [3, 3]);
  });

  const krYaml = () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'kr-dart-quarters.yml'), 'utf8').split('\r\n').join('\n');
    const code = wf.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    const [head, ...parts] = code.split(/^jobs:\n/m).join('').split(/^(?= {2}[a-z][a-z0-9_-]*:\n {4})/m);
    return { code, head, jobs: parts.filter((p) => /\n {4}runs-on:/.test(p)) };
  };

  await t('R5 P1-1: only the job bound to environment opendart reads a secret, and it runs only on main', () => {
    const { head, jobs } = krYaml();
    assert.ok(!/secrets/.test(head), 'no secret above the jobs');
    const reading = jobs.filter((j) => /secrets/.test(j));
    assert.equal(reading.length, 1, 'exactly one job reads a secret');
    assert.match(reading[0], /^ {2}fetch:\n/);
    for (const j of jobs) assert.equal(/\n {4}environment: opendart\n/.test(j), j === reading[0], 'environment opendart on the key job and only there');
    assert.match(reading[0], /\n {4}needs: route\n {4}if: needs\.route\.outputs\.main == 'true' && github\.ref == 'refs\/heads\/main'\n/);
    // the key is a repository secret: no other workflow or action file may name it or take all secrets at once
    const others = fs.readdirSync(path.join(ROOT, '.github'), { recursive: true }).map((f) => String(f).split('\\').join('/'))
      .filter((f) => /\.ya?ml$/.test(f) && f !== 'workflows/kr-dart-quarters.yml');
    assert.ok(others.includes('workflows/daily-pull.yml'), 'the scan sees the other workflows');
    const readers = others.filter((f) => fs.readFileSync(path.join(ROOT, '.github', f), 'utf8').split('\n')
      .some((l) => !/^\s*#/.test(l) && /OPENDART_API_KEY|secrets:\s*inherit|toJSON\(\s*secrets|secrets\[/i.test(l)));
    assert.deepEqual(readers, [], 'the OpenDART key is read outside kr-dart-quarters.yml');
  });

  await t('R5 P2-2: a branch run says it fetched nothing and runs the offline self-check', () => {
    const { code, jobs } = krYaml();
    const self = jobs.find((j) => /^ {2}selfcheck:\n/.test(j));
    assert.ok(self, 'a branch run has its own job');
    assert.match(self, /\n {4}needs: route\n {4}if: needs\.route\.outputs\.main != 'true'\n/);
    assert.match(self, /run: echo "::warning::[^\n]*nothing was fetched/);
    assert.match(self, /run: node tests\/kr-dart-quarters\.test\.js/);
    assert.ok(!/--store-out|--cap=300/.test(code), 'no branch fetch left');
    assert.equal(code.split('fetch-kr-dart-quarters.js').length, 2, 'one fetch call, in the key job');
  });

  await t('R5 P2-3: this workflow never joins main-push', () => {
    assert.ok(!/main-push/.test(krYaml().code));
  });

  await t('round 6 P2-2: the fiscal year end is asked again after 90 days; a changed month is marked, never relabelled', async () => {
    const dir = tmp(), day = path.join(dir, 'board', '2026-12-18'), file = path.join(dir, 'kr.json');
    const pit = { revenueQ: [100], revenueQEnds: ['2026-03-31'], reportingCurrencyOriginal: 'KRW', fxRateApplied: 1 };
    boardDay(day, [{ ticker: '110000.KS', pit }, { ticker: '120000.KS', pit }]);
    const q1 = { '2026-11013': [{ basis: 'CFS', account: 'ifrs-full_Revenue', sjDiv: 'IS', value: 100, ytd: 100, confirmedBy: [] }] };
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, market: 'KR', currency: 'KRW', unit: 'won', sources: {},
      tickers: { '110000.KS': { corpCode: '00000001', name: 'march' }, '120000.KS': { corpCode: '00000002', name: 'december' } },
      companies: { '00000001': { accMt: '03', reports: {} }, '00000002': { accMt: '12', reports: q1 } } }));
    const now = { '00000001': '12', '00000002': '03' };
    const warned = [];
    const onDay = async (iso) => {
      const calls = [];
      await F.main({ argv: [], key: FAKE_KEY, liveStore: file, boardDir: day, pauseMs: 0, now: () => new Date(iso), log: (m) => warned.push(m),
        getJson: async (u) => { const q = new URL(u).searchParams, ep = new URL(u).pathname.split('/').pop(); calls.push(ep + ' ' + q.get('corp_code'));
          return ep === 'company.json' ? { status: '000', acc_mt: now[q.get('corp_code')] } : { status: '013' }; },
        getBuffer: async () => { throw new Error('complete mapping must stay cached'); } });
      return calls;
    };
    assert.deepEqual(await onDay('2026-12-22T13:00:00Z'), ['company.json 00000001', 'company.json 00000002'], 'both asked, then no report of a changed firm');
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual([s.companies['00000001'].accMt, s.companies['00000002'].accMt], ['03', '12'], 'the stored month stays');
    assert.deepEqual(s.companies['00000002'].reports, q1);
    const rep = R.compare(s, R.boardRows(day));
    assert.deepEqual(rep.summary.categories, { 'fiscal-year-end-changed': 2 });
    assert.deepEqual(rep.summary.namedNotCompared['fiscal-year-end-changed'], ['march', 'december']);
    assert.deepEqual([rep.summary.coverageBaseFirms, rep.summary.comparedFirms], [2, 0], 'stays in the coverage base');
    assert.match(rep.firms[1].reason, /stored month 12.*now.*03/);
    const logs = [];
    R.main(['--store=' + file, '--board-dir=' + day], (m) => logs.push(m));
    assert.match(logs.join(' '), /fiscal year end changed.*march.*december/);
    assert.deepEqual(await onDay('2027-03-21T13:00:00Z'), [], '89 days: not yet');
    assert.ok(warned.some((l) => l.startsWith('::warning::') && /00000002: fiscal year end month is 03, stored 12: firm marked/.test(l)), 'the change is a warning in the run');
    // a marked firm gives no quarters, whoever reads the store (N7)
    assert.deepEqual(K.singleQuarters(s.companies['00000002']), {});
    assert.equal(K.singleQuarters({ ...s.companies['00000002'], yearEnd: undefined })['2026-03-31'].value, 100);
    // changed and changed back: recorded, still marked, and both texts say so (N2)
    now['00000002'] = '12';
    warned.length = 0;
    assert.deepEqual(await onDay('2027-03-22T13:00:00Z'), ['company.json 00000001', 'company.json 00000002']);
    const back = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(back.companies['00000002'].yearEnd.seen.map((x) => x.accMt), ['03', '12']);
    assert.ok(warned.some((l) => l.startsWith('::warning::') && /00000002: .*changed to 03 and back to the stored 12: firm stays marked/.test(l)));
    const again = R.compare(back, R.boardRows(day));
    assert.deepEqual(again.summary.categories, { 'fiscal-year-end-changed': 2 });
    assert.match(again.firms[1].reason, /changed to 03 and back to the stored month 12/);
  });

  // N1: `count` stored or new firms, `silent` of them never get a fiscal year end; every report but Q3 2026 is there
  const market = (count, silent, { stored = true, answer = () => ({ status: '013' }) } = {}) => {
    const dir = tmp(), day = path.join(dir, 'board', '2026-10-20'), file = path.join(dir, 'kr.json');
    const corp = (i) => String(10000000 + i), codes = Array.from({ length: count }, (_, i) => String(100000 + i));
    boardDay(day, codes.map((code) => ({ ticker: code + '.KS', pit: null })));
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, market: 'KR', sources: {},
      tickers: Object.fromEntries(codes.map((code, i) => [code + '.KS', { corpCode: corp(i), name: 'firm' + i }])),
      companies: stored ? Object.fromEntries(codes.map((code, i) => [corp(i), { accMt: '12', reports: {} }])) : {} }));
    const logs = [];
    const run1 = (n, filed = n >= 20) => F.main({ argv: [], key: FAKE_KEY, liveStore: file, boardDir: day, pauseMs: 0, log: (m) => logs.push(m), clock: () => 0,
      now: () => new Date(Date.parse('2026-10-21T13:00:00Z') + n * 86400000),
      getJson: async (u) => {
        const q = new URL(u).searchParams, c = q.get('corp_code'), y = q.get('bsns_year'), code = q.get('reprt_code');
        if (u.includes('company.json')) return Number(c) - 10000000 < silent ? answer() : { status: '000', acc_mt: '12' };
        if (y === '2026' && code === '11014' && !filed) return { status: '013' };
        return { status: '000', list: [{ ...rev('IS', '10', '10'), corp_code: c, bsns_year: y, reprt_code: code }] };
      },
      getBuffer: async () => { throw new Error('complete mapping must stay cached'); } });
    const q3 = () => Object.values(JSON.parse(fs.readFileSync(file, 'utf8')).companies).filter((x) => x.reports['2026-11014']).length;
    return { run: run1, q3, logs };
  };

  await t('N1: five of 230 stored firms without a fiscal year end never stop the reports of the others', async () => {
    const m = market(230, 5);
    let r;
    for (let n = 0; n <= 40; n += 1) { r = await m.run(n); assert.equal(r.exitCode, 0, 'day ' + n); }
    assert.equal(m.q3(), 230, 'the Q3 report filed on day 20 is stored for every firm on day 40');
    assert.deepEqual([r.failures, r.yearEndFailures], [0, 5]);
    const named = m.logs.filter((l) => l.startsWith('::warning::') && /no fiscal year end for 5 firm/.test(l)).at(-1);
    for (let i = 0; i < 5; i += 1) assert.ok(named.includes(`${10000000 + i} firm${i}`), 'firm' + i + ' is named');
  });

  await t('N1: the same for new firms; ten that never answer do not keep the ones behind them from being asked', async () => {
    const m = market(30, 5, { stored: false });
    await m.run(20);
    for (const n of [21, 22]) assert.equal((await m.run(n)).exitCode, 0);
    assert.equal(m.q3(), 25);
    const many = market(30, 12, { stored: false });
    assert.equal((await many.run(20)).exitCode, 1, 'ten in a row are loud');
    await many.run(21);
    assert.equal(many.q3(), 18, 'the failed ones went to the back');
  });

  await t('N1: an outage of the whole endpoint stays loud, but the reports of stored firms are still asked; a key status stops', async () => {
    for (const answer of [() => { throw new Error('HTTP 500'); }, () => ({ status: '900' })]) {
      const m = market(30, 30, { answer });
      const r = await m.run(20);
      assert.deepEqual([r.exitCode, r.yearEndFailures, m.q3()], [1, 10, 30]);
      assert.ok(m.logs.some((l) => l.startsWith('::warning::') && /endpoint down/.test(l)));
      assert.equal((await market(30, 30, { answer, stored: false }).run(20)).exitCode, 1, 'first run');
    }
    for (const [status, code] of [['020', 0], ['010', 1]]) {
      const m = market(30, 30, { answer: () => ({ status }) });
      const r = await m.run(20);
      assert.deepEqual([r.calls, r.exitCode, m.q3()], [1, code, 0], status);
      assert.ok(!m.logs.some((l) => /no fiscal year end for/.test(l)), 'says nothing about the firm');
    }
  });

  await t('round 6 P2-2: at most 20 fiscal year ends are asked again per run, the longest unasked first', async () => {
    const dir = tmp(), day = path.join(dir, 'board', '2026-12-18'), file = path.join(dir, 'kr.json');
    const codes = Array.from({ length: 60 }, (_, i) => String(100000 + i));
    boardDay(day, codes.map((code) => ({ ticker: code + '.KS', pit: null })));
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, market: 'KR', sources: {},
      tickers: Object.fromEntries(codes.map((code, i) => [code + '.KS', { corpCode: String(10000000 + i) }])),
      companies: Object.fromEntries(codes.map((code, i) => [String(10000000 + i), { accMt: '03', reports: {} }])) }));
    const seen = new Set();
    const onDay = async (iso) => {
      let n = 0;
      // the first firm never answers: it must not keep its place at the front
      await F.main({ argv: [], key: FAKE_KEY, liveStore: file, boardDir: day, pauseMs: 0, now: () => new Date(iso), log: () => {},
        getJson: async (u) => { const corp = new URL(u).searchParams.get('corp_code'); n++; seen.add(corp);
          if (corp === '10000000') throw new Error('reset'); return { status: '000', acc_mt: '03' }; },
        getBuffer: async () => { throw new Error('complete mapping must stay cached'); } });
      return n;
    };
    assert.equal(await onDay('2026-12-22T13:00:00Z'), 20);
    assert.equal(await onDay('2026-12-23T13:00:00Z'), 20);
    assert.equal(await onDay('2026-12-24T13:00:00Z'), 20);
    assert.equal(seen.size, 60, 'every firm was asked within three runs');
    assert.equal(await onDay('2026-12-25T13:00:00Z'), 1, 'only the failed one, again');
  });

  await t('round 6 P2-3 and P3-1: newer is measured against the newest board value, newer DART quarters are cells', () => {
    const o = [{ basis: 'CFS', account: 'ifrs-full_Revenue', sjDiv: 'IS', value: 100, ytd: 200, confirmedBy: [] }];
    const store = { tickers: { '000660.KS': { corpCode: 'A' } }, companies: { A: { accMt: '12', reports: { '2026-11012': o, '2026-11014': [{ ...o[0], ytd: 300 }] } } } };
    const of = (revenueQ, revenueQEnds) => R.compare(store, new Map([['000660.KS', { board: 's', pit: { revenueQ, revenueQEnds, reportingCurrencyOriginal: 'KRW', fxRateApplied: 1 } }]]));
    const cells = (res) => res.firms[0].rows[0].cells.map((c) => [c.periodEnd, c.cat, c.dartKrw]);
    const empty = of([null, 100], ['2026-09-30', '2026-06-30']);
    assert.deepEqual([empty.summary.firmsWhereDartIsNewer, empty.firms[0].rows[0].boardNewest], [1, '2026-06-30'], 'an empty board cell is no board quarter');
    assert.deepEqual(cells(empty), [['2026-09-30', 'dart-only', 100], ['2026-06-30', 'agree', 100]], 'no second cell for the same quarter');
    const older = of([100], ['2026-06-30']);
    assert.deepEqual(cells(older), [['2026-06-30', 'agree', 100], ['2026-09-30', 'dart-only', 100]]);
    assert.deepEqual([older.summary.firmsWhereDartIsNewer, older.summary.quarterCells['dart-only'], older.summary.categories.agree], [1, 1, 1]);
    // an older DART quarter that the board does not carry is no cell
    assert.deepEqual(cells(of([100], ['2026-09-30'])), [['2026-09-30', 'agree', 100]]);
    // N3: a board without any value is older than every DART quarter; a row that cannot be read is not
    for (const row of [[[], []], [[null], ['2026-06-30']]]) {
      const none = of(...row);
      assert.deepEqual([none.summary.firmsWhereDartIsNewer, cells(none).map((c) => c[0]).sort()], [1, ['2026-06-30', '2026-09-30']]);
    }
    const usd = R.compare(store, new Map([['000660.KS', { board: 's', pit: { revenueQ: [], revenueQEnds: [], reportingCurrencyOriginal: 'USD', fxRateApplied: 1 } }]]));
    assert.deepEqual([usd.summary.firmsWhereDartIsNewer, cells(usd)], [0, []]);
  });

  await t('round 6 P2-4: a failed comparison step is said in the run and in the step summary', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'kr-dart-quarters.yml'), 'utf8').split('\r\n').join('\n');
    const steps = wf.split(/^      - /m);
    const at = steps.findIndex((x) => x.startsWith('name: Compare with the board'));
    assert.match(steps[at], /\n {8}id: report\n/);
    assert.match(steps[at], /\n {8}timeout-minutes: \d\b/, 'a hanging comparison must end before the job does');
    const say = steps[at + 1];
    assert.match(say, /^name: Say when the comparison failed\n/);
    assert.match(say, /\n {8}if: \$\{\{ !cancelled\(\) && steps\.gate\.outputs\.has_key == 'true' && steps\.report\.outcome != 'success' \}\}\n/);
    assert.match(say, /echo "::warning::kr-dart comparison/);
    assert.match(say, />> "\$GITHUB_STEP_SUMMARY"/);
  });

  // ── shadow guarantee ───────────────────────────────────────────────────────────────────────────────────────
  await t('shadow guarantee: no code outside the KR pass, its report and this test opens kr.json; loadStores ignores it', () => {
    const allowed = new Set(['scripts/fetch-kr-dart-quarters.js', 'scripts/kr-dart-shadow-report.js', 'tests/kr-dart-quarters.test.js', '.github/workflows/kr-dart-quarters.yml']);
    const hits = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
        const rel = d ? d + '/' + e.name : e.name;
        if (e.isDirectory()) { if (!/^(node_modules|\.git|\.codex-worktrees|snapshots|snapshots-smallcap|prices-max|board-history|picks-history|data-cache|external-data|tests\/fixtures)$/.test(rel)) walk(rel); continue; }
        if (!/\.(js|cjs|mjs|ya?ml)$/.test(e.name) || allowed.has(rel)) continue;
        const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        // the file name in code, or a market list with 'kr' in a file that builds exchange-quarters paths (review L7)
        // also with a directory in front ('external-data/exchange-quarters/kr.json', Codex review P2-4)
        if (/['"`/\\]kr\.json(?![\w.-])|['"`]kr['"`]\s*\+\s*['"`]\.json/.test(text)
          || (/exchange-quarters/.test(text) && /\[[^\]\n]*['"`]kr['"`][^\]\n]*\]/.test(text))) hits.push(rel);
      }
    };
    walk('');
    assert.deepEqual(hits, [], 'kr.json is read somewhere: the store is no longer a shadow, this needs the formula path first');
    const X = require('../lib/exchange-quarter-check.js');
    const withKr = tmp();
    fs.writeFileSync(path.join(withKr, 'kr.json'), JSON.stringify({ schemaVersion: 1, market: 'KR', companies: {}, sources: {} }));
    assert.equal(Object.keys(X.loadStores(withKr)).includes('kr'), false, 'an existing kr.json is not loaded');
  });

  await t('workflow: runs only with the secret, the key only in the fetch step, never red for other jobs', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'kr-dart-quarters.yml'), 'utf8');
    const lines = wf.split('\n');
    const keyLines = lines.filter((l) => l.includes('secrets.OPENDART_API_KEY'));
    assert.equal(keyLines.length, 2, 'once to test that it exists, once for the fetch step');
    assert.ok(keyLines.some((l) => /^\s+OPENDART_API_KEY: \$\{\{ secrets\.OPENDART_API_KEY \}\}\s*$/.test(l)), 'the fetch step gets the key as env');
    assert.ok(keyLines.some((l) => /HAS_KEY: \$\{\{ secrets\.OPENDART_API_KEY != '' \}\}/.test(l)), 'the gate step only sees whether it exists');
    assert.ok(!/(echo|printf|cat)[^\n]*(\$\{?OPENDART_API_KEY|secrets\.OPENDART_API_KEY)/.test(wf), 'the key is never echoed');
    assert.ok(!/\$\{?OPENDART_API_KEY\b/.test(wf), 'no shell expansion of the key in any run block (the script reads it from env)');
    assert.ok(!/^\s+OPENDART_API_KEY:/m.test(wf.split('\n    steps:')[0]), 'no job- or workflow-wide key');
    for (const step of wf.split(/^      - /m).slice(1)) {
      if (!/^\s+OPENDART_API_KEY: \$\{\{ secrets\.OPENDART_API_KEY \}\}/m.test(step)) continue;
      assert.match(step, /^\s+if:.*github\.ref == 'refs\/heads\/main'/m, 'a step receiving the key must run only on main');
    }
    assert.match(wf, /steps\.gate\.outputs\.has_key == 'true'/);
    assert.match(wf, /continue-on-error: true/);
    assert.match(wf, /kr-dart-quarters-main/);
    const on = wf.slice(wf.indexOf('\non:\n'), wf.indexOf('\npermissions:'));
    const triggers = on.split('\n').filter((l) => /^ {2}[a-z_]+:/.test(l)).map((l) => l.trim().split(':')[0]);
    assert.deepEqual(triggers, ['schedule', 'workflow_dispatch'], 'no pull_request(_target) or workflow_run: they would hand the key to branch code or make VEROEFFENTLICHEN true');
    assert.ok(!/uses: actions\/[a-z-]+@v\d/.test(wf), 'actions pinned by commit sha');
  });

  assert.equal(sha(LIVE), liveBefore, 'the live kr.json changed during the test');
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
