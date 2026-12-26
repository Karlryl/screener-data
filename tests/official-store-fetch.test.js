'use strict';
// Run standalone: node tests/official-store-fetch.test.js (exit 0 green, 1 red).
// Two fetch steps behind the daily official store (W17 step 10) as processes of their own, with a stand-in in place of https.get: the late cover
// pages go on after an end and ask again for what failed, and the cutter of the filed precision keeps our firms and whole-registrant figures only.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib'), { spawnSync } = require('node:child_process');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'official-store-fetch-')), WEB = path.join(TMP, 'web'), LOG = path.join(TMP, 'log.txt'), STUB = path.join(TMP, 'stub.js');
let failed = 0;
const check = (name, fn) => { try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.stack).slice(0, 900)); } };
const put = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); }, gz = (o) => zlib.gzipSync(JSON.stringify(o)), readGz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
fs.mkdirSync(WEB);
put(STUB, `const https = require('node:https'), fs = require('node:fs'), { Readable } = require('node:stream'), { EventEmitter } = require('node:events');
https.get = (url, options, done) => { const name = String(url).split('/').pop(), file = ${JSON.stringify(WEB)} + '/' + name, range = /bytes=(\\d+)-(\\d+)/.exec(options.headers.Range || ''); fs.appendFileSync(${JSON.stringify(LOG)}, name + '\\n');
  const there = fs.existsSync(file), all = there ? fs.readFileSync(file) : Buffer.alloc(0), res = Readable.from([range ? all.subarray(Number(range[1]), Number(range[2]) + 1) : all]);
  res.statusCode = there ? (range ? 206 : 200) : 404; res.headers = { 'content-range': 'bytes */' + all.length }; setImmediate(() => done(res)); const req = new EventEmitter(); req.setTimeout = () => req; req.destroy = () => req; return req; };`);
const run = (script, args) => { fs.writeFileSync(LOG, ''); const r = spawnSync(process.execPath, ['-r', STUB, path.join(__dirname, '../scripts', script), ...args], { encoding: 'utf8', env: { ...process.env, SEC_CONTACT: 'Test Runner test@example.com' } }); return { ...r, asked: fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean) }; };

const cache = path.join(TMP, 'cache'), subs = path.join(TMP, 'subs'), DAY = '2026-12-19';
const filings = (rows) => gz({ name: 'X', filings: { files: [], recent: { form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), accessionNumber: rows.map((r) => r[2]), reportDate: rows.map(() => '2026-10-31'), items: rows.map(() => ''), primaryDocument: rows.map((r) => r[2] + '.htm'), isInlineXBRL: rows.map((r) => r[3] ?? 1) } } });
const instance = (count) => '<xbrl><context id="c"><entity/><period><instant>2026-12-01</instant></period></context><dei:EntityCommonStockSharesOutstanding contextRef="c" unitRef="s" decimals="0">' + count + '</dei:EntityCommonStockSharesOutstanding></xbrl>';
const month = (accns) => gz({ sub: accns.map((adsh) => ({ adsh, cik: '1', form: '10-Q', filed: '20261110', period: '20260930' })), num: [], txt: [], dim: [] });
const late = () => run('sec-share-events-fetch.js', ['--step', 'late', '--cache', cache, '--subs', subs, '--as-of', DAY]);

check('late cover pages: a failed one is named and asked for again, one without an instance is not, a read one stays', () => {
  put(path.join(cache, 'fsn/2026-11.json.gz'), month(['old'])); put(path.join(subs, '0000000001.json.gz'), filings([['10-Q', '2026-12-02', 'b1'], ['10-Q', '2026-12-03', 'a2'], ['10-K', '2026-12-04', 'c3', 0], ['10-Q', '2026-12-21', 'later'], ['10-Q', '2026-11-10', 'old']]));
  put(path.join(WEB, 'b1_htm.xml'), instance(5));
  const first = late(); assert.equal(first.status, 0, first.stderr); assert.deepEqual(first.asked, ['b1_htm.xml', 'a2_htm.xml']);
  const one = readGz(path.join(cache, 'late.json.gz')); assert.deepEqual(one.sub.map((s) => s.adsh), ['b1']); assert.deepEqual(one.withoutInstance.map((x) => [x.accn, x.failed]), [['a2', true], ['c3', undefined]]);
  put(path.join(WEB, 'a2_htm.xml'), instance(7));
  const second = late(); assert.deepEqual(second.asked, ['a2_htm.xml']);
  const two = readGz(path.join(cache, 'late.json.gz')); assert.deepEqual(two.sub.map((s) => s.adsh), ['a2', 'b1'], 'in the order of the filings, not of the reading'); assert.deepEqual(two.num.map((n) => n.value), ['7', '5']); assert.deepEqual(two.withoutInstance.map((x) => x.accn), ['c3']);
  put(path.join(WEB, 'broken_htm.xml'), '<html>no such page</html>'); put(path.join(subs, '0000000002.json.gz'), filings([['10-Q', '2026-12-05', 'broken']]));
  assert.deepEqual([late().status, readGz(path.join(cache, 'late.json.gz')).withoutInstance.find((x) => x.accn === 'broken').failed], [0, true], 'one unreadable file does not end the step');
});
check('late cover pages: what a bulk month holds by now leaves the late file', () => {
  put(path.join(cache, 'fsn/2026-12.json.gz'), month(['a2', 'b1', 'c3', 'broken'])); const r = late(); assert.equal(r.status, 0, r.stderr); assert.deepEqual(r.asked, []);
  const x = readGz(path.join(cache, 'late.json.gz')); assert.deepEqual([x.sub, x.num, x.withoutInstance], [[], [], []]);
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

fs.rmSync(TMP, { recursive: true, force: true });
console.log(failed ? failed + ' FAILED' : 'official-store-fetch: all passed');
process.exit(failed ? 1 : 0);
