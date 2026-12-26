'use strict';
// tests/sec-warnings-update.test.js: the daily run of scripts/sec-warnings.js against an invented SEC (no network). Firm 0000320193 stands for any firm; its filings are invented.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), zlib = require('node:zlib');
const { update, publish, newState, secFetcher, readState, writeState, main, READER } = require('../scripts/sec-warnings.js'), { fileErrors } = require('../lib/sec-warnings.js');
const CIK = '0000320193', A = (n) => '0000320193-26-' + String(n).padStart(6, '0');
const BASE = [{ form: '10-K', filed: '2020-10-30', event: '2020-09-26', accn: '0000320193-20-000001' }, { form: '10-Q', filed: '2026-07-31', event: '2026-06-27', accn: A(1) }];
const EIGHT = { form: '8-K', filed: '2026-08-05', event: '2026-08-04', items: '4.02,9.01', accn: A(2) }, NT = { form: 'NT 10-Q', filed: '2026-08-05', event: '2026-06-27', accn: A(3) };
const TEXT = '<html><body><p>Item 4.02 Non-Reliance on Previously Issued Financial Statements</p><p>On August 4, 2026, the Board concluded that the financial statements should no longer be relied upon.</p></body></html>';

const INDEX = (rows) => ['Company Name            Form Type   CIK         Date Filed  File Name', '-'.repeat(90), ...[...Array.from({ length: 200 }, () => ['4', '0000000777']), ...rows].map(([form, cik, accn = '0000000001-26-000001']) =>
  'SOME INC'.padEnd(24) + form.padEnd(12) + String(Number(cik)).padEnd(12) + '20260805    edgar/data/' + Number(cik) + '/' + accn + '.txt'), 'von Some One'.padEnd(24) + '4'.padEnd(12) + '888'.padEnd(12) + '20260805    edgar/data/888/0000000001-26-000002.txt'].join('\n');
const page = (rows) => ({ accessionNumber: rows.map((r) => r.accn), form: rows.map((r) => r.form), filingDate: rows.map((r) => r.filed), reportDate: rows.map((r) => r.event), items: rows.map((r) => r.items || ''), primaryDocument: rows.map(() => 'main.htm') });

/** A small SEC: `filed` is what the firm's list shows, `index` the daily index rows by day (absent = no index), `texts` the main documents by accession. */
function sec({ filed = BASE, index = {}, texts = {}, files = [], pages = {}, change = (url, body) => body, names = ['AAPL'] }) {
  const asked = [], list = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [i, { ticker: 'X' + i, cik_str: 9000000 + i }])); list.a = { ticker: 'AAPL', cik_str: 320193 };
  const get = async (url) => {
    asked.push(url.replace(/^https:\/\/(www|data)\.sec\.gov\//, ''));
    const day = /company\.(\d{4})(\d\d)(\d\d)\.idx/.exec(url), accn = Object.keys(texts).find((a) => url.includes(a.replace(/-/g, '')) && url.endsWith('/main.htm')), old = Object.keys(pages).find((p) => url.endsWith(p));
    const body = url.endsWith('company_tickers.json') ? JSON.stringify(list) : day ? (index[day.slice(1).join('-')] ? INDEX(index[day.slice(1).join('-')]) : null)
      : old ? JSON.stringify(page(pages[old])) : url.endsWith('/submissions/CIK' + CIK + '.json') ? JSON.stringify({ cik: CIK, name: 'Firm', tickers: names, formerNames: [], filings: { files, recent: page(filed) } }) : accn ? texts[accn] : null;
    const out = change(url, body);
    if (out instanceof Error) throw out;
    return out;
  };
  return { get, asked, count: (s) => asked.filter((u) => u.includes(s)).length };
}
const UNIVERSE = [{ t: 'AAPL', b: 'tech' }, { t: 'APC.DE', b: 'tech' }, { t: 'NOCIK' }], net = (m = 'SEC answered 503') => Object.assign(new Error(m), { network: true });
const run = (state, asOf, server, late = () => false) => update(state && structuredClone(state), { asOf, universe: UNIVERSE, get: server.get, late });
const row = (state, asOf) => { const r = publish(state, asOf).rows.find((x) => x.ticker === 'AAPL'); return [r.check, r.reason, r.signs.map((s) => s.kind), r.unclear.map((u) => u.why)]; };
const calm = async () => (await run(null, '2026-08-05', sec({}))).state;
const days = (...d) => Object.fromEntries(d.map((x) => ['2026-08-' + x, []]));

test('first run: every listing without a dot, on a board or not; a listing SEC does not know is named', async () => {
  const state = await calm(), f = publish(state, '2026-08-05');
  assert.deepEqual([row(state, '2026-08-05'), f.indexedThrough, f.without, f.counts.listings], [['full', null, [], []], '2026-08-04', [{ ticker: 'NOCIK', reason: 'not-in-sec-ticker-list' }], 2]);
});

test('only the firm the index names is read, then the document of its new item', async () => {
  const state = await calm(), quiet = sec({ index: { '2026-08-05': [['4', CIK, A(9)], ['SC 13G', CIK, A(8)]] } }), none = await run(state, '2026-08-06', quiet);
  assert.deepEqual([quiet.count('submissions'), none.stats.lists, none.state.indexedThrough], [0, 0, '2026-08-05']);
  const server = sec({ filed: [...BASE, EIGHT, NT], index: { '2026-08-05': [['8-K', CIK, A(2)], ['NT 10-Q', CIK, A(3)]] }, texts: { [A(2)]: TEXT } }), r = await run(state, '2026-08-06', server);
  assert.deepEqual(row(r.state, '2026-08-06'), ['full', null, ['late-quarterly', 'non-reliance'], []]);
  assert.deepEqual([server.count('submissions'), server.count('main.htm'), server.asked.length], [1, 1, 4]);
  const next = sec({ filed: [...BASE, EIGHT, NT], index: days('06') });
  await run(r.state, '2026-08-07', next);
  assert.deepEqual([next.count('main.htm'), next.count('submissions')], [0, 0], 'a text is read once');
});

test('every form that matters makes the list be read: signs, corrections, the reports after a late one, the end of the duty', async () => {
  const state = await calm();
  for (const [form, reads] of [['8-K', 1], ['8-K/A', 1], ['8-K12B', 1], ['NT 10-K', 1], ['NT 10-Q', 1], ['NT 10-Q/A', 1], ['NT 20-F', 1], ['10-K', 1], ['10-Q', 1], ['10-K/A', 1], ['20-F', 1], ['40-F', 1], ['15F-12B', 1], ['15-12G', 0], ['NT 11-K', 0], ['4', 0], ['S-8', 0], ['424B3', 0]]) {
    const server = sec({ index: { '2026-08-05': [[form, CIK, A(7)]] } });
    await run(state, '2026-08-06', server);
    assert.equal(server.count('submissions'), reads, form);
  }
});

test('until the list shows the filing the index names, nothing is said; what was confirmed before stays', async () => {
  const state = (await run(await calm(), '2026-08-06', sec({ filed: [...BASE, EIGHT], index: { '2026-08-05': [['8-K', CIK, A(2)]] }, texts: { [A(2)]: TEXT } }))).state;
  const lag = await run(state, '2026-08-07', sec({ filed: [...BASE, EIGHT], index: { '2026-08-06': [['8-K', CIK, A(5)]] } }));
  assert.deepEqual([row(lag.state, '2026-08-07'), lag.state.pending], [['none', 'filing-not-seen-yet', ['non-reliance'], []], { [CIK]: { [A(5)]: '2026-08-06' } }]);
  const there = await run(lag.state, '2026-08-08', sec({ filed: [...BASE, EIGHT, { form: '8-K', filed: '2026-08-06', event: '2026-08-06', items: '8.01', accn: A(5) }], index: days('07') }));
  assert.deepEqual([row(there.state, '2026-08-08'), there.state.pending], [['full', null, ['non-reliance'], []], {}]);
  const weeks = Object.fromEntries(['07', '10', '11', '12', '13', '14', '17', '18', '19', '20'].map((d) => ['2026-08-' + d, []]));
  const late = async (gone, other, asOf = '2026-08-21', whole = false) => { const r = (await run(lag.state, asOf, sec({ filed: [...BASE, EIGHT], index: weeks, change: (url, body) => (url.endsWith(A(5) + '-index.htm') ? (gone === true ? null : gone || 'page') : url.endsWith('-index.htm') ? (other ? 'page' : null) : body) }))).state; return whole ? r : r.pending; };
  assert.deepEqual(await late(true, true), {}, 'a filing that is gone at SEC is forgotten after two weeks');
  const waits = { [CIK]: { [A(5)]: '2026-08-06' } };
  for (const [gone, other] of [[false, true], [true, false]]) assert.deepEqual(await late(gone, other), waits, 'it is still there, or no filing can be found');
  assert.deepEqual(await late(true, true, '2026-08-20'), waits, 'not before two weeks are over');
  const no = await late(net('SEC answered 403'), true, '2026-08-21', true);
  assert.deepEqual([no.pending, row(no, '2026-08-21').slice(0, 2)], [waits, ['none', 'filing-not-seen-yet']], 'a refusal never ends the wait');
});

test('a text that is missing, cut off or refused is unclear and asked for again; one that says nothing of the item stays unclear', async () => {
  const state = await calm(), index = { '2026-08-05': [['8-K', CIK, A(2)]] }, go = (texts, change) => run(state, '2026-08-06', sec({ filed: [...BASE, EIGHT], index, texts, change }));
  for (const [name, r] of Object.entries({ missing: await go({}), 'cut off': await go({ [A(2)]: TEXT.slice(0, 40) }), refused: await go({}, (url, body) => (url.endsWith('main.htm') ? net() : body)) })) {
    assert.deepEqual([row(r.state, '2026-08-06'), r.stats.failed.length], [['full', null, [], ['text-not-read']], 1], name);
    const again = await run(r.state, '2026-08-07', sec({ filed: [...BASE, EIGHT], index: days('06'), texts: { [A(2)]: TEXT } }));
    assert.deepEqual(row(again.state, '2026-08-07'), ['full', null, ['non-reliance'], []], name);
  }
  const other = await go({ [A(2)]: '<html><p>Item 8.01 Other Events</p></html>' });
  assert.deepEqual(row(other.state, '2026-08-06'), ['full', null, [], ['code-and-text-differ']]);
});

test('older pages of the list are read when the look-back needs them; without them the firm is not read', async () => {
  const name = 'CIK' + CIK + '-submissions-001.json', files = [{ name, filingFrom: '2020-01-01', filingTo: '2026-01-31' }, { name: 'CIK' + CIK + '-submissions-002.json', filingFrom: '2001-01-01', filingTo: '2019-12-31' }], old = { ...EIGHT, filed: '2025-03-03', event: '2025-03-03' };
  const server = sec({ filed: BASE.slice(1), files, pages: { [name]: [BASE[0], old] }, texts: { [A(2)]: TEXT } }), r = await run(null, '2026-08-05', server);
  assert.deepEqual([row(r.state, '2026-08-05'), server.count('submissions-002')], [['full', null, ['non-reliance'], []], 0]);
  assert.equal(publish(r.state, '2026-08-05').rows[0].from, '2024-08-05');
  assert.deepEqual(row((await run(null, '2026-08-05', sec({ filed: BASE.slice(1), files }))).state, '2026-08-05'), ['none', 'list-not-read', [], []]);
});

test('a day without an index is waited for; it becomes a gap once a later day has one and holds the file back', async () => {
  const state = await calm(), wait = await run(state, '2026-08-07', sec({}));
  assert.deepEqual([wait.state.indexedThrough, wait.state.gaps], ['2026-08-04', []]);
  const gap = await run(state, '2026-08-07', sec({ index: days('06') }));
  assert.deepEqual([gap.state.indexedThrough, gap.state.gaps, publish(gap.state, '2026-08-07').indexedThrough], ['2026-08-06', ['2026-08-05'], '2026-08-04']);
  const late = await run(gap.state, '2026-08-08', sec({ index: { '2026-08-05': [['8-K', CIK, A(1)]], ...days('07') } }));
  assert.deepEqual([late.state.gaps, late.stats.touched], [[], 1], 'the late index still counts');
  const look = await run(state, '2026-08-08', sec({ index: days('06', '07') }));
  assert.deepEqual([look.stats.lists, look.state.gaps], [1, []], 'three days after a gap all lists are read, and it is closed');
});

test('Christmas 2026: the day without an index holds nothing up, and nothing filed on it gets lost', async () => {
  // SEC gave no index for Thursday 2026-12-24. The 25th is a holiday, then comes a weekend; the next index is that of Monday the 28th.
  const state = { ...await calm(), indexedThrough: '2026-12-23' }, filed = [...BASE, { form: '10-Q', filed: '2026-10-30', event: '2026-09-26', accn: A(4) }], late = { form: 'NT 10-Q', filed: '2026-12-24', event: '2026-09-26', accn: A(5) }, monday = { ...EIGHT, filed: '2026-12-28', event: '2026-12-28', accn: A(6) };
  Object.assign(state.firms[CIK], { seen: '2026-12-22' });
  const behind = (s, asOf) => fileErrors(publish(s, asOf), asOf).filter((e) => /behind/.test(e)), said = (s, asOf) => [s.indexedThrough, s.gaps, publish(s, asOf).indexedThrough, row(s, asOf)[2], behind(s, asOf)];
  const days28 = { '2026-12-28': [['8-K', CIK, A(6)]] }, texts = { [A(6)]: TEXT }, noLists = (url, body) => (url.includes('/submissions/') ? net() : body);
  for (const asOf of ['2026-12-26', '2026-12-27', '2026-12-28']) assert.deepEqual(said((await run(state, asOf, sec({ filed }))).state, asOf), ['2026-12-23', [], '2026-12-23', [], []], 'waits on ' + asOf);
  const on29 = (await run(state, '2026-12-29', sec({ filed: [...filed, late, monday], index: days28, texts }))).state;
  assert.deepEqual(said(on29, '2026-12-29'), ['2026-12-28', [], '2026-12-28', ['non-reliance', 'late-quarterly'], []], 'Monday counts, and the list read after the 24th shows what was filed on it');
  const open = (await run(state, '2026-12-29', sec({ filed, index: days28, change: noLists }))).state;
  assert.deepEqual(said(open, '2026-12-29').slice(0, 3), ['2026-12-28', ['2026-12-24'], '2026-12-23'], 'without the lists the day stays open and the file says so');
  const found = await run(open, '2026-12-30', sec({ filed: [...filed, late, monday], index: { '2026-12-24': [['NT 10-Q', CIK, A(5)]], '2026-12-29': [] }, texts }));
  assert.deepEqual([found.stats.indexDays, ...said(found.state, '2026-12-30')], [2, '2026-12-29', [], '2026-12-29', ['non-reliance', 'late-quarterly'], []], 'an index that comes late is read');
});

test('a few lists SEC does not give do not hold a gap open for good; those firms alone are not read. Many of them do', async () => {
  const many = Array.from({ length: 100 }, (_, i) => ({ t: 'X' + i })), state = { ...newState('2026-08-05') }, list = (await calm()).firms[CIK].list;
  for (let i = 0; i < 100; i++) { state.tickers['X' + i] = '000' + (9000000 + i); state.firms['000' + (9000000 + i)] = { list, reader: READER, seen: '2026-08-04' }; }
  const go = async (bad, asOf = '2026-08-08', late = () => false) => {
    const server = sec({ index: days('06', '07') }), get = async (url) => { const m = /CIK000(\d{7})\.json$/.exec(url); return m ? (Number(m[1]) - 9000000 < bad ? null : JSON.stringify({ cik: m[1], name: 'F', formerNames: [], filings: { files: [], recent: page(BASE) } })) : server.get(url); };
    const r = (await update(structuredClone(state), { asOf, universe: many, get, late })).state, f = publish(r, asOf);
    return [r.gaps, f.indexedThrough, f.rows.filter((x) => x.reason === 'list-not-read').map((x) => x.ticker)];
  };
  assert.deepEqual(await go(0), [[], '2026-08-07', []]);
  assert.deepEqual(await go(2), [[], '2026-08-07', ['X0', 'X1']]);
  assert.deepEqual(await go(3), [['2026-08-05'], '2026-08-04', []]);
  assert.deepEqual((await go(2, '2026-08-07'))[0], ['2026-08-05'], 'not before the lists were looked at');
  let n = 0;
  assert.deepEqual((await go(1, '2026-08-08', () => ++n > 99))[0], ['2026-08-05'], 'the time ran out before they were asked');
});

test('an index that cannot be read in full is no index', async () => {
  const state = await calm(), index = { '2026-08-05': [['NT 10-Q', CIK, A(3)]] }, whole = (f) => run(state, '2026-08-06', sec({ index, change: (url, body) => (url.endsWith('.idx') ? f(body) : body) }));
  assert.equal((await whole((b) => b)).state.indexedThrough, '2026-08-05');
  for (const [name, f] of Object.entries({ 'no rows': (b) => b.split('\n').slice(0, 2).join('\n'), 'cut behind a row': (b) => b.split('\n').slice(0, -2).join('\n') + '\n', 'one odd row': (b) => b.replace('von Some', 'APPLE INC   8-K  ?\nvon Some'), 'cut off': (b) => b.slice(0, 3000), 'no number': (b) => b.replace('0000000001-26-000001.txt', 'x.txt') })) assert.equal((await whole(f)).state.indexedThrough, '2026-08-04', name);
});

test('every list is read again after a week, and after a new version of the reader; until then that firm is not checked', async () => {
  const state = await calm(), week = days('05', '06', '07', '10', '11');
  assert.equal((await run(state, '2026-08-11', sec({ index: week }))).stats.lists, 0);
  assert.equal((await run(state, '2026-08-12', sec({ index: week }))).stats.lists, 1);
  state.firms[CIK].reader = 0;
  assert.deepEqual(row(state, '2026-08-05'), ['none', 'list-not-read', [], []]);
  assert.equal((await run(state, '2026-08-06', sec({ index: days('05') }))).stats.lists, 1);
  const read = (await run(await calm(), '2026-08-06', sec({ filed: [...BASE, EIGHT], index: { '2026-08-05': [['8-K', CIK, A(2)]] }, texts: { [A(2)]: TEXT } }))).state;
  read.textReader = 0;
  assert.equal((await run(read, '2026-08-07', sec({ index: days('06'), texts: { [A(2)]: TEXT } }))).stats.texts, 1);
});

test('a refusal keeps what is known, five in a row or the end of the time stop the run, the longest waiting firm comes first', async () => {
  const state = await calm(); state.firms[CIK].seen = '2026-07-01';
  const no = await run(state, '2026-08-06', sec({ index: days('05'), change: (url, body) => (url.includes('/submissions/') ? net() : body) }));
  assert.deepEqual([row(no.state, '2026-08-06'), no.stats.failed.length, no.state.asked], [['full', null, [], []], 1, { [CIK]: '2026-08-06' }], 'the index says that nothing was filed');
  assert.equal(row((await run(null, '2026-08-05', sec({ change: (url, body) => (url.includes('/submissions/') ? '{"filings":' : body) }))).state, '2026-08-05')[1], 'list-not-read');
  assert.equal(row((await run(null, '2026-08-05', sec({ change: (url, body) => (url.includes('/submissions/') ? body.replace(CIK, '0000000001') : body) }))).state, '2026-08-05')[1], 'list-not-read', 'the list of another firm');
  const eight = Array.from({ length: 8 }, (_, i) => ({ t: 'X' + i })), go = (from, late, change) => update(from, { asOf: '2026-08-05', universe: eight, get: sec({ change }).get, late });
  const refused = await go(null, () => false, (url, body) => (url.includes('/submissions/') ? net() : body));
  assert.deepEqual([refused.stats.failed.length, refused.stats.left, refused.stats.stopped], [5, 3, true]);
  assert.equal((await go(null, () => false)).stats.stopped, false);
  const order = []; await go(refused.state, () => false, (url, body) => { if (url.includes('/submissions/')) order.push(Number(/(\d+)\.json/.exec(url)[1]) - 9000000); return body; });
  assert.deepEqual(order.slice(0, 3), [5, 6, 7]);
  assert.equal((await go(null, () => true)).stats.left, 8);
});

test('a short ticker list or a shrunken universe stops the run; without the universe file the last listings stand', async () => {
  const state = await calm();
  await assert.rejects(update(structuredClone(state), { asOf: '2026-08-06', universe: UNIVERSE, get: async () => JSON.stringify({ a: { ticker: 'AAPL', cik_str: 320193 } }), late: () => false }), /only 1 entries/);
  await assert.rejects(update(structuredClone(state), { asOf: '2026-08-06', universe: UNIVERSE.slice(0, 1), get: sec({}).get, late: () => false }), /only 1 US listings after 2/);
  assert.deepEqual(Object.keys((await update(structuredClone(state), { asOf: '2026-08-06', universe: UNIVERSE.slice(0, 1), get: sec({ index: days('05') }).get, late: () => false, shrink: true })).state.tickers), ['AAPL'], 'after somebody has looked at it');
  await assert.rejects(update(null, { asOf: '2026-08-06', universe: null, get: sec({}).get, late: () => false }), /no US listing/);
  assert.equal(publish((await update(state, { asOf: '2026-08-06', universe: null, get: sec({ index: days('05') }).get, late: () => false })).state, '2026-08-06').counts.listings, 2);
});

test('the contact goes to sec.gov alone, also after a redirect; only 404 means not there, 403 for a daily index too; each request is tried twice, a refusal after a pause', async () => {
  const real = globalThis.fetch, seen = [], map = { 'https://www.sec.gov/a': [302, 'https://data.sec.gov/b'], 'https://data.sec.gov/b': [200], 'https://www.sec.gov/c': [302, 'https://sec.gov.example.org/d'], 'https://www.sec.gov/e': [404], 'https://www.sec.gov/f': [403], 'https://www.sec.gov/g': [500], 'https://www.sec.gov/h': [302, 'http://www.sec.gov/i'], 'https://www.sec.gov/x': [200] };
  let once = 0; // the first answer of the address x
  globalThis.fetch = async (url, o) => { seen.push([url, o.headers['User-Agent'], o.redirect]); const [status, to] = url.endsWith('/x') && once ? [once] : map[url]; if (url.endsWith('/x')) once = 0; return new Response(status === 200 ? 'body' : null, { status, headers: to ? { location: to } : {} }); };
  try {
    const get = secFetcher('dummy', 1, 40), tries = (x) => seen.filter(([url]) => url.endsWith('/' + x)).length;
    assert.equal(await get('https://www.sec.gov/a'), 'body');
    for (const bad of ['c', 'f', 'g', 'h']) await assert.rejects(get('https://www.sec.gov/' + bad), (e) => e.network === true && !/dummy/.test(e.message));
    assert.deepEqual([tries('f'), tries('g')], [2, 2]);
    assert.deepEqual([await get('https://www.sec.gov/e'), await get('https://www.sec.gov/f', { absent403: true }), tries('e'), tries('f')], [null, null, 1, 3]);
    for (const [status, least] of [[403, 35], [429, 35], [503, 35], [500, 0]]) {
      once = status; const t = Date.now();
      assert.equal(await get('https://www.sec.gov/x'), 'body', status + ': the second try');
      assert.ok(Date.now() - t >= least, status + ': a pause');
    }
    assert.ok(seen.every(([url, agent, redirect]) => /^https:\/\/(www|data)\.sec\.gov\//.test(url) && agent === 'dummy' && redirect === 'manual'));
    const from = Date.now(), slow = secFetcher('dummy'); for (let i = 0; i < 4; i++) await slow('https://www.sec.gov/e');
    assert.ok(Date.now() - from >= 740, 'four requests a second');
  } finally { globalThis.fetch = real; }
});

test('a broken cached state falls back to the seed; the check refuses a guarded term and an old file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-warnings-')), at = (n) => path.join(dir, n), saved = process.env.FONDS_GUARD_TERMS;
  try {
    const state = await calm();
    fs.writeFileSync(at('broken'), 'x'); fs.writeFileSync(at('other'), zlib.gzipSync('{"schema":"other"}')); writeState(at('seed'), state);
    assert.deepEqual([readState(at('broken'), at('seed')), readState(at('other'), at('seed')), readState(at('none'), undefined)], [state, state, null]);
    fs.writeFileSync(at('file.json'), JSON.stringify(publish(state, '2026-08-05')));
    const check = (day) => main(['check', '--file', at('file.json'), '--first', 'yes', '--as-of', day]);
    process.env.FONDS_GUARD_TERMS = ''; assert.deepEqual([await check('2026-08-05'), await check('2026-08-06')], [0, 1]);
    process.env.FONDS_GUARD_TERMS = 'NOT-IN-SEC-TICKER'; assert.equal(await check('2026-08-05'), 1);
    assert.deepEqual([await main(['update']), await main(['check', '--x', '1']), await main(['check', '--file', at('file.json'), '--as-of', '2026-08-05'])], [2, 2, 2], 'without a published file to compare with the caller must say so');
    assert.equal(newState('2026-08-05').indexedThrough, '2026-08-04');
  } finally { if (saved === undefined) delete process.env.FONDS_GUARD_TERMS; else process.env.FONDS_GUARD_TERMS = saved; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('no ticker is a key of the file', async () => {
  const f = publish(await calm(), '2026-08-05');
  assert.ok(Array.isArray(f.rows) && Array.isArray(f.without));
  assert.ok(!/"(AAPL|NOCIK)":/.test(JSON.stringify(f)));
});

test('a run that would take a sign away writes no file, leaves the published one as it is and says so; the state goes on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-warnings-')), at = (n) => path.join(dir, n), real = globalThis.fetch, contact = process.env.SEC_CONTACT, log = console.log, said = [];
  const state = (await run(await calm(), '2026-08-06', sec({ filed: [...BASE, EIGHT], index: { '2026-08-05': [['8-K', CIK, A(2)]] }, texts: { [A(2)]: TEXT } }))).state;
  const go = async (server, asOf, ...more) => {
    globalThis.fetch = async (url) => { const body = await server.get(url); return new Response(body, { status: body !== null ? 200 : /\/company\.\d{8}\.idx/.test(url) ? 403 : 404 }); };
    said.length = 0; console.log = (s) => said.push(s);
    try { return await main(['update', '--universe', at('universe.json'), '--state', at('state'), '--out', at('out.json'), '--as-of', asOf, ...more]); } finally { console.log = log; }
  };
  try {
    process.env.SEC_CONTACT = 'dummy dummy@example.com';
    fs.writeFileSync(at('universe.json'), JSON.stringify({ rows: UNIVERSE })); writeState(at('state'), state); fs.writeFileSync(at('out.json'), JSON.stringify(publish(state, '2026-08-06')));
    const before = fs.readFileSync(at('out.json'), 'utf8'), lost = sec({ filed: BASE, index: { '2026-08-06': [['8-K', CIK, A(1)]] } }), old = ['--previous', at('out.json')];
    assert.equal(await go(lost, '2026-08-07', ...old), 1);
    assert.equal(fs.readFileSync(at('out.json'), 'utf8'), before);
    assert.ok(said.some((s) => /^::error::.*NOT PUBLISHED.*AAPL: sign non-reliance/.test(s)));
    assert.equal(readState(at('state')).indexedThrough, '2026-08-06');
    assert.equal(await go(lost, '2026-08-07', '--previous', at('nowhere.json')), 1, 'a published file that did not arrive is no first run');
    assert.equal(await go(lost, '2026-08-07'), 2);
    assert.equal(await go(lost, '2026-08-07', ...old, '--accept-lost', A(2)), 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(at('out.json'), 'utf8')).rows[0].signs, []);
    assert.equal(await main(['check', '--file', at('out.json'), ...old, '--as-of', '2999-01-01']), 2, 'a day ahead of the clock');
    fs.writeFileSync(at('universe.json'), JSON.stringify({ rows: UNIVERSE.slice(0, 1) }));
    const half = sec({ filed: BASE, index: { '2026-08-07': [['8-K', CIK, A(1)]] } });
    await assert.rejects(go(half, '2026-08-08', ...old), /only 1 US listings after 2/);
    assert.equal(await go(half, '2026-08-08', ...old, '--accept-shrink', 'yes'), 0, 'the release reaches the universe too');
    assert.equal(JSON.parse(fs.readFileSync(at('out.json'), 'utf8')).counts.listings, 1);
    // Monday has no index yet, and SEC says so with 403: the run goes on and waits for the day.
    assert.equal(await go(sec({ filed: BASE }), '2026-08-11', ...old), 0, 'a daily index that SEC answers with 403 is not there yet');
    assert.deepEqual([readState(at('state')).indexedThrough, readState(at('state')).gaps], ['2026-08-09', []]);
  } finally { globalThis.fetch = real; console.log = log; if (contact === undefined) delete process.env.SEC_CONTACT; else process.env.SEC_CONTACT = contact; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a state ahead of the data day stops the run; a ticker missing in SEC\'s list keeps its firm only while the firm\'s own list names it', async () => {
  const state = await calm(), nameless = (await run(null, '2026-08-05', sec({ names: ['AAPLW'] }))).state;
  await assert.rejects(run(state, '2026-08-04', sec({})), /ahead of the data day/);
  const swap = (to) => (url, body) => (url.endsWith('company_tickers.json') ? (to ? body.replace('"cik_str":320193', '"cik_str":' + to) : body.replace('"AAPL"', '"OTHER"')) : body), cik = async (to, from = state) => (await run(from, '2026-08-06', sec({ index: days('05'), change: swap(to) }))).state.tickers;
  assert.deepEqual([await cik(null), await cik(9000001), await cik(null, nameless), await cik(320193, nameless)], [{ AAPL: CIK, NOCIK: null }, { AAPL: '0009000001', NOCIK: null }, { AAPL: null, NOCIK: null }, { AAPL: CIK, NOCIK: null }]);
  const back = await run({ ...state, tickers: { ...state.tickers, NOCIK: null } }, '2026-08-06', sec({ index: days('05'), change: swap(9000001) })), later = await run(back.state, '2026-08-07', sec({ index: days('06'), change: swap(null) }));
  assert.equal(later.state.tickers.AAPL, null, 'a ticker another firm had in between does not fall back to the old number');
});
