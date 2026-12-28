'use strict';
// Run standalone: node tests/official-store-fetch.test.js (exit 0 green, 1 red).
// The fetch steps behind the daily official store (W17 step 10) as processes of their own, with a stand-in in place of https.get: the late cover
// pages go on after an end and ask again for what failed, and the cutter of the filed precision keeps our firms and whole-registrant figures only.
// A file SEC does not have ends no step; three refusals in a row do.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib'), { spawnSync } = require('node:child_process');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'official-store-fetch-')), WEB = path.join(TMP, 'web'), LOG = path.join(TMP, 'log.txt'), STUB = path.join(TMP, 'stub.js');
let failed = 0;
const check = (name, fn) => { try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.stack).slice(0, 900)); } };
const put = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); }, gz = (o) => zlib.gzipSync(JSON.stringify(o)), readGz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
fs.mkdirSync(WEB);
put(STUB, `const https = require('node:https'), fs = require('node:fs'), { Readable } = require('node:stream'), { EventEmitter } = require('node:events');
https.get = (url, options, done) => { const name = String(url).split('/').pop(), file = ${JSON.stringify(WEB)} + '/' + name, range = /bytes=(\\d+)-(\\d+)/.exec(options.headers.Range || ''); fs.appendFileSync(${JSON.stringify(LOG)}, name + '\\n');
  const there = fs.existsSync(file), all = there ? fs.readFileSync(file) : Buffer.alloc(0), res = Readable.from([range ? all.subarray(Number(range[1]), Number(range[2]) + 1) : all]);
  res.statusCode = there ? (range ? 206 : 200) : process.env.BUSY ? 503 : 404; res.headers = { 'content-range': 'bytes */' + all.length }; setImmediate(() => done(res)); const req = new EventEmitter(); req.setTimeout = () => req; req.destroy = () => req; return req; };
globalThis.fetch = async (url, o) => { const name = String(url).split('/').pop(), file = ${JSON.stringify(WEB)} + '/' + name; fs.appendFileSync(${JSON.stringify(LOG)}, name + (o.signal ? '' : ' without a time limit') + '\\n'); return fs.existsSync(file) ? new Response(fs.readFileSync(file)) : new Response('', { status: process.env.BUSY ? 503 : 404 }); };
if (process.env.BUSY) { const wait = globalThis.setTimeout; globalThis.setTimeout = (fn, ms, ...rest) => wait(fn, ms / 500, ...rest); }   // the scripts rest up to fifteen seconds after a refusal
`);
const run = (script, args, more = {}) => { fs.writeFileSync(LOG, ''); const r = spawnSync(process.execPath, ['-r', STUB, path.join(__dirname, '../scripts', script), ...args], { encoding: 'utf8', env: { ...process.env, SEC_CONTACT: 'Test Runner test@example.com', ...more } }); return { ...r, asked: fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean) }; };

const cache = path.join(TMP, 'cache'), subs = path.join(TMP, 'subs'), DAY = '2026-12-19';
const filings = (rows) => gz({ name: 'X', filings: { files: [], recent: { form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), accessionNumber: rows.map((r) => r[2]), reportDate: rows.map(() => '2026-10-31'), items: rows.map(() => ''), primaryDocument: rows.map((r) => r[2] + '.htm'), isInlineXBRL: rows.map((r) => r[3] ?? 1) } } });
const instance = (count) => '<xbrl><context id="c"><entity/><period><instant>2026-12-01</instant></period></context><dei:EntityCommonStockSharesOutstanding contextRef="c" unitRef="s" decimals="0">' + count + '</dei:EntityCommonStockSharesOutstanding></xbrl>';
const month = (accns) => gz({ sub: accns.map((adsh) => ({ adsh, cik: '1', form: '10-Q', filed: '20261110', period: '20260930' })), num: [], txt: [], dim: [] });
const ACCN = (i) => '0000000001-26-' + String(i).padStart(6, '0');
const late = () => run('sec-share-events-fetch.js', ['--step', 'late', '--cache', cache, '--subs', subs, '--as-of', DAY]);

check('late cover pages: a failed one is named and asked for again, one without an instance is not, a read one stays', () => {
  put(path.join(cache, 'fsn/2026-11.json.gz'), month([ACCN(1)])); put(path.join(subs, '0000000001.json.gz'), filings([['10-Q', '2026-12-02', ACCN(3)], ['10-Q', '2026-12-03', ACCN(2)], ['10-K', '2026-12-04', ACCN(4), 0], ['10-Q', '2026-12-21', ACCN(5)], ['10-Q', '2026-11-10', ACCN(1)]]));
  put(path.join(WEB, ACCN(3) + '_htm.xml'), instance(5));
  const first = late(); assert.equal(first.status, 0, first.stderr); assert.deepEqual(first.asked, [ACCN(3) + '_htm.xml', ACCN(2) + '_htm.xml']);
  const one = readGz(path.join(cache, 'late.json.gz')); assert.deepEqual(one.sub.map((s) => s.adsh), [ACCN(3)]); assert.deepEqual(one.withoutInstance.map((x) => [x.accn, x.failed]), [[ACCN(2), true], [ACCN(4), undefined]]);
  put(path.join(WEB, ACCN(2) + '_htm.xml'), instance(7));
  const second = late(); assert.deepEqual(second.asked, [ACCN(2) + '_htm.xml']);
  const two = readGz(path.join(cache, 'late.json.gz')); assert.deepEqual(two.sub.map((s) => s.adsh), [ACCN(2), ACCN(3)], 'in the order of the filings, not of the reading'); assert.deepEqual(two.num.map((n) => n.value), ['7', '5']); assert.deepEqual(two.withoutInstance.map((x) => x.accn), [ACCN(4)]);
  put(path.join(WEB, ACCN(6) + '_htm.xml'), '<html>no such page</html>'); put(path.join(subs, '0000000002.json.gz'), filings([['10-Q', '2026-12-05', ACCN(6)]]));
  assert.deepEqual([late().status, readGz(path.join(cache, 'late.json.gz')).withoutInstance.find((x) => x.accn === ACCN(6)).failed], [0, true], 'one unreadable file does not end the step');
});
check('late cover pages: what a bulk month holds by now leaves the late file', () => {
  put(path.join(cache, 'fsn/2026-12.json.gz'), month([ACCN(2), ACCN(3), ACCN(4), ACCN(6)])); const r = late(); assert.equal(r.status, 0, r.stderr); assert.deepEqual(r.asked, []);
  const x = readGz(path.join(cache, 'late.json.gz')); assert.deepEqual([x.sub, x.num, x.withoutInstance], [[], [], []]);
});

check('files SEC does not have, one after another: every one is named and the step goes to its end; three refusals still stop it', () => {
  const dir = path.join(TMP, 'gone'), at = (...x) => path.join(dir, ...x), firms = [1, 2, 3, 4], cik = (i) => String(i).padStart(10, '0'), accn = (i) => cik(i) + '-26-000001', last = (r) => JSON.parse(r.stdout.trim().split('\n').at(-1));
  const lists = (form) => { for (const i of firms) { const s = JSON.parse(zlib.gunzipSync(filings([[form, '2026-12-03', accn(i)]]))); s.filings.recent.primaryDocument = ['gone.htm']; put(at('sec/subs', cik(i) + '.json.gz'), gz(s)); } };
  put(at('cache/fsn/2026-11.json.gz'), month([ACCN(9)])); put(at('filings.json'), JSON.stringify(firms.map((i) => ({ cik: cik(i), accn: accn(i) })))); fs.mkdirSync(at('print'));
  for (const i of firms) put(at('sec/facts', cik(i) + '.json.gz'), gz({ cik: i, facts: { 'us-gaap': { Revenues: { units: { USD: [{ start: '2026-07-01', end: '2026-09-30', val: 5, accn: accn(i), form: '10-Q', filed: '2026-12-03', fy: 2026, fp: 'Q3' }] } } } } }));
  put(at('listings.json'), JSON.stringify(firms.map((i) => ({ ticker: 'T' + i, cik: cik(i), status: 'ok' })))); put(at('shares/listings.json'), JSON.stringify(firms.map((i) => ({ ticker: 'T' + i, name: 'T', board: 'b', cik: cik(i), asOf: '2026-11-01', value: 5 }))));
  put(at('shares/shares.ndjson.gz'), zlib.gzipSync(firms.map((i) => JSON.stringify({ cik: cik(i), name: 'T', accn: accn(i), document: 'gone.htm', value: 5, classes: [{ class: 'A', value: 5 }] })).join('\n') + '\n'));
  // [script, form in the filing lists, arguments, exit code at four 404, how it names them, requests per file at a refusal]
  for (const [script, form, args, code, named, tries] of [
    ['sec-share-events-fetch.js', '10-Q', ['--step', 'late', '--cache', at('cache'), '--subs', at('sec/subs'), '--as-of', DAY], 0, () => readGz(at('cache/late.json.gz')).withoutInstance.filter((x) => x.failed).length, 3],
    ['sec-instance-fetch.js', '10-Q', ['--sec', at('sec'), '--filings', at('filings.json'), '--out', at('instances')], 1, (r) => last(r).failed.length, 1],
    ['sec-statement-fetch.js', '10-Q', ['--sec', at('sec'), '--listings', at('listings.json'), '--as-of', DAY, '--print', at('print')], 1, (r) => last(r).failed.length, 1],
    ['sec-cover-text-fetch.js', '424B5', ['--shares', at('shares'), '--out', at('cover')], null, (r) => last(r).errors, 2],
    ['sec-new-shares-report.js', '424B5', ['--shares', at('shares'), '--subs', at('sec/subs'), '--as-of', DAY, '--cache', at('new.ndjson'), '--out', at('new'), '--fetch', 'yes'], 1, (r) => last(r).unread, 2]]) {
    lists(form); const gone = run(script, args); assert.deepEqual([gone.asked.length, named(gone)], [4, 4], script + ' ' + gone.stderr); if (code !== null) assert.equal(gone.status, code, script);
    const busy = run(script, args, { BUSY: '1' }); assert.deepEqual([busy.status, busy.asked.length], [1, 3 * tries], script + ' ' + busy.stderr); assert.match(busy.stderr, /three (?:refusals|failures) in a row/, script);
  }
});

/** An archive as SEC publishes it, deflated. */
function zip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, text] of Object.entries(files)) { const raw = Buffer.from(text), data = zlib.deflateRawSync(raw), n = Buffer.from(name), l = Buffer.alloc(30), d = Buffer.alloc(46); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(n.length, 26); d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(8, 10); d.writeUInt32LE(data.length, 20); d.writeUInt32LE(raw.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(at, 42); parts.push(l, n, data); dir.push(d, n); at += 30 + n.length + data.length; }
  const cd = Buffer.concat(dir), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, end]);
}
const table = (...rows) => rows.map((r) => r.join('\t')).join('\n') + '\n';
check('filed precision: our firms, periodic reports, no dimension and no co-registrant; an archive already there is not read again', () => {
  const NONE = '0x00000000', num = (adsh, dimh, coreg, dcml) => [adsh, 'Assets', 'us-gaap/2026', '20260930', '0', 'USD', dimh, coreg, '0', '0', '100', dcml, '0'];
  put(path.join(WEB, '2026_11_notes.zip'), zip({ 'sub.tsv': table(['adsh', 'cik', 'name', 'form', 'period', 'filed'], ['a', '1', 'A', '10-Q', '20260930', '20261105'], ['b', '1', 'A', '8-K', '20260930', '20261105'], ['c', '9', 'C', '10-Q', '20260930', '20261105']),
    'num.tsv': table(['adsh', 'tag', 'version', 'ddate', 'qtrs', 'uom', 'dimh', 'coreg', 'durp', 'datp', 'value', 'dcml', 'iprx'], num('a', NONE, '', '-6'), num('a', '0x11', '', '-5'), num('a', NONE, 'Sub', '-4'), num('b', NONE, '', '-3'), num('c', NONE, '', '-2')) }));
  put(path.join(TMP, 'ciks.json'), JSON.stringify({ ciks: { '0000000001': ['A'] } }));
  const args = ['--out', path.join(TMP, 'precision'), '--archives', '2026-11', '--ciks', path.join(TMP, 'ciks.json')], r = run('sec-precision-fetch.js', args); assert.equal(r.status, 0, r.stderr);
  const x = readGz(path.join(TMP, 'precision/2026-11.json.gz')); assert.deepEqual(x.sub, [['a', '1', '10-Q', '20260930', '20261105']]); assert.deepEqual(x.num, [num('a', NONE, '', '-6')]); assert.deepEqual([x.month, x.lines, x.columns.num.at(-2)], ['2026-11', { sub: 3, num: 5 }, 'dcml']);
  assert.deepEqual(run('sec-precision-fetch.js', args).asked, []); assert.equal(run('sec-precision-fetch.js', ['--out', path.join(TMP, 'precision'), '--archives', '2025q4', '--ciks', path.join(TMP, 'ciks.json')]).status, 1, 'an archive that is not there is an error');
});

check('names of SEC in paths: a bad one is a named failure of its firm, nothing is written outside', () => {
  const evil = '../../../ESCAPED/x', dir = path.join(TMP, 'names'), sec = path.join(dir, 'a/b/sec'), store = path.join(dir, 'a/b/cache'), all = () => fs.readdirSync(TMP, { recursive: true }).filter((n) => /ESCAPED/.test(n));
  put(path.join(WEB, 'a_htm.xml'), instance(5)); put(path.join(WEB, 'a.htm'), 'text'); put(path.join(WEB, 'FilingSummary.xml'), '<x/>');
  put(path.join(sec, 'subs/0000000001.json.gz'), filings([['10-Q', '2026-12-02', evil], ['10-Q', '2026-12-03', ACCN(9)]])); put(path.join(dir, 'filings.json'), JSON.stringify([{ cik: '0000000001', accn: evil }, { cik: '0000000001', accn: ACCN(9) }]));
  const document = (name) => { const f = path.join(sec, 'subs/0000000001.json.gz'), s = readGz(f); s.filings.recent.primaryDocument = ['a.htm', name]; put(f, gz(s)); };
  document('a.htm'); let r = run('sec-instance-fetch.js', ['--sec', sec, '--filings', path.join(dir, 'filings.json'), '--out', path.join(dir, 'a/b/out')]), last = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.deepEqual([r.status, last.fetched, last.failed.length, r.asked], [1, 1, 1, ['a_htm.xml']], r.stderr); assert.match(last.failed[0], /^CIK 1 \.\.\/\.\.\/\.\.\/ESCAPED\/x unusable name/);
  document('../a.htm'); r = run('sec-instance-fetch.js', ['--sec', sec, '--filings', path.join(dir, 'filings.json'), '--out', path.join(dir, 'a/b/out2')]); assert.deepEqual([r.status, r.asked, JSON.parse(r.stdout.trim()).failed.length], [1, [], 2]);
  document('a.htm'); put(path.join(store, 'fsn/2026-11.json.gz'), month([ACCN(1)]));
  r = run('sec-share-events-fetch.js', ['--step', 'late', '--cache', store, '--subs', path.join(sec, 'subs'), '--as-of', DAY]); assert.equal(r.status, 0, r.stderr); const got = readGz(path.join(store, 'late.json.gz'));
  assert.deepEqual([got.sub.map((s) => s.adsh), got.withoutInstance.map((x) => [x.cik, x.accn, x.failed])], [[ACCN(9)], [['0000000001', evil, true]]]); assert.match(r.stderr, /0000000001 unusable name in the filing list/);
  const hit = (accn, file) => ({ ciks: ['0000000001'], accn, file, filed: '2026-12-10', form: '8-K', type: '8-K' }); put(path.join(store, 'search.json.gz'), gz({ asOf: DAY, complete: true, hits: [hit(evil, 'a.htm'), hit(ACCN(8), '../a.htm'), hit(ACCN(7), 'a.htm')] }));
  r = run('sec-share-events-fetch.js', ['--step', 'events', '--cache', store, '--subs', path.join(sec, 'subs'), '--as-of', DAY]); assert.equal(r.status, 0, r.stderr); const events = readGz(path.join(store, 'events.json.gz'));
  assert.deepEqual([events.documents.map((x) => x.accn), events.missing.map((x) => [x.cik, x.accn])], [[ACCN(7)], [['0000000001', evil], ['0000000001', ACCN(8)]]]);
  put(path.join(sec, 'facts/0000000001.json.gz'), gz({ cik: 1, facts: { 'us-gaap': { Revenues: { units: { USD: [[evil, '2026-06-30', '2026-08-01'], [ACCN(9), '2026-09-30', '2026-11-05']].map(([accn, end, filed]) => ({ start: '2026-01-01', end, val: 5, accn, form: '10-Q', filed, fy: 2026, fp: 'Q3' })) } } } } }));
  put(path.join(dir, 'listings.json'), JSON.stringify([{ ticker: 'A', cik: '0000000001', status: 'ok' }])); fs.mkdirSync(path.join(dir, 'print'), { recursive: true });
  r = run('sec-statement-fetch.js', ['--sec', sec, '--listings', path.join(dir, 'listings.json'), '--as-of', DAY, '--print', path.join(dir, 'print')]); last = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.deepEqual([r.status, last.filings, r.asked], [1, 1, ['FilingSummary.xml']]); assert.match(last.failed.join(), /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/1\/ unusable accession number "\.\.\/\.\.\/\.\.\/ESCAPED\/x"$/);
  assert.deepEqual(all(), []);
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(failed ? failed + ' FAILED' : 'official-store-fetch: all passed');
process.exit(failed ? 1 : 0);
