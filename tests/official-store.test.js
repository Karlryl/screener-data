'use strict';
// Run standalone: node tests/official-store.test.js (exit 0 green, 1 red).
// The daily official store (W17 step 10): input folder, build, package. No network: a stand-in answers as SEC does (archives by byte range, daily
// index, one address per firm), and stand-ins for the existing scripts write small files from what lies in the input folder. The last
// block packs 32 real listings of 2026-12-19 and hands the package to the real readers.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib'), crypto = require('node:crypto'), { spawnSync } = require('node:child_process');
const { collect, loadManifest, unfinished, listOf, dayIsOver, changedFiles, halfStored } = require('../lib/official-store-inputs.js');
const { NetStop, limiter, startBudget, reader } = require('../lib/official-store-net.js');
const { build, steps } = require('../scripts/official-store-build.js');
const { check: checkParts, pack, tar, gzip, verify, FILES } = require('../scripts/official-store-pack.js');
const { assemble } = require('../scripts/official-snapshot-shadow.js');
const { writeCorpus } = require('../scripts/official-corpus.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'official-store-')), COMMIT = 'a'.repeat(40);
let failed = 0, passed = 0, folders = 0;
const check = async (name, fn) => { try { await fn(); passed++; console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.stack).slice(0, 1200)); } };
const fresh = (name) => { const d = path.join(TMP, name + '-' + folders++); fs.mkdirSync(d, { recursive: true }); return d; };
const put = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data)); };
const gz = (o) => zlib.gzipSync(typeof o === 'string' ? o : JSON.stringify(o)), readGz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex'), list = (d) => (fs.existsSync(d) ? fs.readdirSync(d).sort() : []);
/** Every file of a folder with the hash of its content. */
const tree = (dir, skip = () => false) => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/')).filter((n) => !skip(n)).sort().map((n) => [n, sha(fs.readFileSync(path.join(dir, n)))]));

/* ---------- the stand-in for SEC ---------- */
const pad = (n) => String(n).padStart(10, '0'), accn = (cik, i) => pad(cik) + '-26-' + String(i).padStart(6, '0');
/** Six invented firms; day = filing day. HIKE files only an 8-K after the first day, DELTA a 10-Q, LATE a 10-Q that its facts lack at first. */
const FIRMS = {
  1: { t: 'ALFA', filings: [['10-K', '2026-02-20', '2025-12-31'], ['10-Q', '2026-11-05', '2026-09-30']] },
  2: { t: 'DELTA', filings: [['10-Q', '2026-11-04', '2026-09-30'], ['10-Q', '2026-12-17', '2026-11-30']] },
  3: { t: 'HIKE', filings: [['10-Q', '2026-11-04', '2026-09-30'], ['8-K', '2026-12-17', '2026-12-16']] },
  4: { t: 'LATE', filings: [['10-Q', '2026-11-03', '2026-09-30'], ['10-Q', '2026-12-18', '2026-11-30']] },
  5: { t: 'NIL', filings: [['8-K', '2026-06-01', '2026-06-01']] },
  6: { t: 'ZETA', filings: [['10-Q', '2026-11-06', '2026-09-30'], ['4', '2026-12-18', '2026-12-17']] },
};
const WATCH = [...Object.values(FIRMS).map((f) => ({ ticker: f.t, name: f.t + ' Inc' })), { ticker: 'SAP.DE', name: 'SAP' }, { ticker: 'GONE', name: 'Gone Inc' }];

function zip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, text] of files) {
    const raw = Buffer.from(text), data = zlib.deflateRawSync(raw), n = Buffer.from(name), local = Buffer.alloc(30), d = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(n.length, 26);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(8, 10); d.writeUInt32LE(data.length, 20); d.writeUInt32LE(raw.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(at, 42);
    parts.push(local, n, data); dir.push(d, n); at += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, end]);
}
/**
 * SEC as it stands on `day` (the archives hold everything filed before it, the addresses of the firms everything filed up to it).
 * built: day of an archive that is older than `day`, { facts, subs }.
 * lacks: accession numbers missing in the facts; unlisted: missing in the filing list; budget: requests until the run has to stop.
 */
function sec({ day, lacks = [], unlisted = [], budget = Infinity, noIndex = [], refuse = null, built = {} }) {
  const shown = (cik, to) => FIRMS[cik].filings.map(([form, filed, period], i) => ({ form, filed, period, accn: accn(cik, i + 1) })).filter((f) => f.filed <= to);
  const subs = (cik, to) => { const f = shown(cik, to).filter((x) => !unlisted.includes(x.accn)).reverse(); return JSON.stringify({ cik: pad(cik), name: FIRMS[cik].t, filings: { files: [], recent: { form: f.map((x) => x.form), filingDate: f.map((x) => x.filed), reportDate: f.map((x) => x.period), accessionNumber: f.map((x) => x.accn), isXBRL: f.map((x) => (/^10-/.test(x.form) ? 1 : 0)), isInlineXBRL: f.map((x) => (/^10-/.test(x.form) ? 1 : 0)), primaryDocument: f.map(() => 'd.htm'), items: f.map(() => '') } } }); };
  const facts = (cik, to) => { const f = shown(cik, to).filter((x) => /^10-/.test(x.form) && !lacks.includes(x.accn)); return f.length ? JSON.stringify({ cik, facts: { 'us-gaap': { Revenues: { units: { USD: f.map((x) => ({ end: x.period, val: 1000 + cik, accn: x.accn, form: x.form, filed: x.filed })) } } } } }) : null; };
  const before = (d) => new Date(Date.parse(d) - 86400000).toISOString().slice(0, 10), calls = [];
  const archive = (text, d) => zip(Object.keys(FIRMS).map((c) => ['CIK' + pad(c) + '.json', text(Number(c), before(d))]).filter(([, x]) => x));
  const index = (d) => 'Company Name'.padEnd(20) + 'Form Type   CIK         Date Filed  File Name\n' + '-'.repeat(60) + '\n' + Object.keys(FIRMS).flatMap((c) => shown(Number(c), d).filter((f) => f.filed === d).map((f) => FIRMS[c].t.padEnd(20) + f.form.padEnd(12) + c.padEnd(12) + d.replace(/-/g, '') + '    edgar/data/' + c + '/' + f.accn + '.txt\n')).join('');
  const days = []; for (let d = '2026-11-01'; d < day; d = new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10)) if (![0, 6].includes(new Date(d).getUTCDay()) && !noIndex.includes(d)) days.push(d);
  const get = async (url, { range } = {}) => {
    if (calls.length >= budget) throw new NetStop('budget', 'stand-in budget');
    calls.push(url);
    if (refuse && refuse.test(url)) throw new NetStop('refused', 'stand-in refusal');
    const send = (body, d = day) => (range ? { status: 206, body: body.subarray(range[0], range[1] + 1), headers: { 'content-range': 'bytes */' + body.length, 'last-modified': new Date(d + 'T06:00:00Z').toUTCString() } } : { status: 200, body, headers: {} }), missing = { status: 404, body: Buffer.alloc(0), headers: {} };
    let m;
    if (url.endsWith('company_tickers.json')) return send(Buffer.from(JSON.stringify({ ...Object.entries(FIRMS).map(([c, f]) => ({ cik_str: Number(c), ticker: f.t })) })));
    if (url.endsWith('companyfacts.zip')) return send(archive(facts, built.facts || day), built.facts);
    if (url.endsWith('submissions.zip')) return send(archive(subs, built.subs || day), built.subs);
    if (url.endsWith('/index.json')) return send(Buffer.from(JSON.stringify({ directory: { item: days.filter((d) => url.includes('QTR' + Math.ceil(Number(d.slice(5, 7)) / 3))).map((d) => ({ name: 'company.' + d.replace(/-/g, '') + '.idx' })) } })));
    if ((m = /company\.(\d{4})(\d\d)(\d\d)\.idx$/.exec(url))) return days.includes(m.slice(1).join('-')) ? send(Buffer.from(index(m.slice(1).join('-')))) : missing;
    if ((m = /companyfacts\/CIK(\d+)\.json$/.exec(url))) { const x = facts(Number(m[1]), day); return x ? send(Buffer.from(x)) : missing; }
    if ((m = /submissions\/CIK(\d+)\.json$/.exec(url))) return send(Buffer.from(subs(Number(m[1]), day)));
    if ((m = /data-sets\/(\d{4})q(\d)\.zip$/.exec(url))) return send(Buffer.from('set ' + m[1] + 'q' + m[2]));
    if ((m = /notes-data-sets\/(\d{4})(q\d|_\d\d)_notes\.zip$/.exec(url))) return (m[2][0] === 'q' ? m[1] < '2026' : m[1] === '2026' && m[2] <= '_11') || (m[1] === '2025' && m[2] === '_12') ? send(Buffer.from('notes')) : missing;
    throw new Error('stand-in knows no ' + url);
  };
  return { get, calls, facts, subs };
}

/* ---------- stand-ins for the existing fetch scripts and calculations ---------- */
const arg = (args, name) => args[args.indexOf(name) + 1];
const SUMMARY = '<Report><HtmlFileName>R2.htm</HtmlFileName><ShortName>Statements of Operations</ShortName><MenuCategory>Statements</MenuCategory></Report>';
const reports = (secDir, cik, asOf) => { const f = path.join(secDir, 'facts', cik + '.json.gz'); return fs.existsSync(f) ? readGz(f).facts['us-gaap'].Revenues.units.USD.filter((x) => x.filed <= asOf) : []; };
const universeOf = (args) => { const cikOf = new Map(Object.entries(JSON.parse(fs.readFileSync(path.join(arg(args, '--sec'), 'ciks.json'))).ciks).flatMap(([c, ts]) => ts.map((t) => [t, c]))); return JSON.parse(fs.readFileSync(arg(args, '--universe'))).rows.map((r) => ({ ...r, cik: cikOf.get(r.t) })); };
function scripts({ noPage = [], log = [], stopAt = null } = {}) {
  const done = (o = {}) => ({ code: 0, out: JSON.stringify(o) + '\n', err: '' });
  const does = {
    'fetch-official-fx.js': (a) => { put(arg(a, '--out'), '{"rates":{}}\n'); return done(); },
    'sec-statement-sets.js': (a) => { for (const n of list(arg(a, '--zips'))) put(path.join(arg(a, '--out'), n.slice(0, 6) + '.done'), 'x'); return done(); },
    'sec-precision-fetch.js': (a) => { put(path.join(arg(a, '--out'), arg(a, '--archives') + '.json.gz'), gz({ name: arg(a, '--archives') })); return done(); },
    'sec-cover-fetch.js': (a) => { put(path.join(arg(a, '--out'), 'fsn', arg(a, '--months') + '.json.gz'), gz({ month: arg(a, '--months') })); return done(); },
    'sec-instance-fetch.js': (a) => { for (const f of JSON.parse(fs.readFileSync(arg(a, '--filings')))) put(path.join(arg(a, '--out'), f.cik, f.accn + '.xml.gz'), gz('<xbrl/>')); return done({ failed: [] }); },
    'sec-statement-fetch.js': (a) => {
      const bad = [], broken = a.includes('--breakdowns');
      if (!broken) for (const l of JSON.parse(fs.readFileSync(arg(a, '--listings')))) for (const r of reports(arg(a, '--sec'), l.cik, arg(a, '--as-of'))) { if (noPage.includes(r.accn)) bad.push('https://www.sec.gov/Archives/edgar/data/' + Number(l.cik) + '/x/R2.htm 404'); else { const d = path.join(arg(a, '--sec'), 'face', l.cik, r.accn); put(path.join(d, 'FilingSummary.xml.gz'), gz(SUMMARY)); put(path.join(d, 'R2.htm.gz'), gz('page ' + r.accn)); } }
      return { ...done({ failed: bad }), code: bad.length ? 1 : 0 };
    },
    'sec-share-events-fetch.js': (a) => { const s = arg(a, '--step'), f = (n) => path.join(arg(a, '--cache'), n); if (s === 'late') put(f('late.json.gz'), gz({ withoutInstance: [] })); if (s === 'search') put(f('search.json.gz'), gz({ asOf: arg(a, '--as-of') })); if (s === 'receipts') put(f('receipts.json'), '{}'); if (s === 'events') put(f('events.json.gz'), gz({ missing: [] })); return done(); },
    'sec-official-report.js': (a) => {
      const lines = [], rows = [], unread = [], asOf = arg(a, '--as-of');
      for (const r of universeOf(a)) {
        const all = reports(arg(a, '--sec'), r.cik, asOf).sort((x, y) => (x.end < y.end ? 1 : -1)), top = all[0], filings = readGz(path.join(arg(a, '--sec'), 'subs', r.cik + '.json.gz')).filings.recent, own = filings.form.findIndex((f, i) => /^10-/.test(f) && filings.filingDate[i] <= asOf);
        if (top && !fs.existsSync(path.join(arg(a, '--sec'), 'face', r.cik, top.accn))) unread.push({ cik: r.cik, accn: top.accn, lacks: ['income'] });
        if (own >= 0 && !all.some((x) => x.accn === filings.accessionNumber[own])) unread.push({ cik: r.cik, accn: filings.accessionNumber[own], lacks: ['figures'] });
        lines.push(JSON.stringify({ cik: r.cik, asOf, status: top ? 'ok' : 'no-companyfacts', newest: top ? { end: top.end, form: top.form, filed: top.filed, accn: top.accn } : null, filings: filings.accessionNumber.filter((_x, i) => filings.filingDate[i] <= asOf && filings.form[i] !== '4') }));
        rows.push({ ticker: r.t, cik: r.cik });
      }
      put(path.join(arg(a, '--out'), 'statements.ndjson.gz'), gz(lines.join('\n') + '\n')); put(path.join(arg(a, '--out'), 'listings.json'), rows); put(path.join(arg(a, '--out'), 'report.json'), { asOf, errors: [], newestNotRead: unread });
      return { ...done(), code: unread.length ? 1 : 0 };
    },
    'filed-precision-report.js': (a) => { const o = (n) => path.join(arg(a, '--out'), n); put(o('report.json'), { input: { asOf: JSON.parse(fs.readFileSync(path.join(arg(a, '--statements'), 'report.json'))).asOf, files: list(arg(a, '--precision')) } }); put(o('missing-filings.json'), []); put(o('changes.csv'), 'ticker,line,kind,end,change,amount,why\n'); return done(); },
    'sec-official-shares-report.js': (a) => { put(path.join(arg(a, '--out'), 'listings.json'), JSON.parse(fs.readFileSync(arg(a, '--universe'))).rows); put(path.join(arg(a, '--out'), 'report.json'), { asOf: arg(a, '--as-of'), months: list(path.join(arg(a, '--cache'), 'fsn')) }); return done(); },
    'sec-cover-text-fetch.js': (a) => { for (const r of JSON.parse(fs.readFileSync(path.join(arg(a, '--shares'), 'listings.json')))) fs.mkdirSync(arg(a, '--out'), { recursive: true }), fs.appendFileSync(path.join(arg(a, '--out'), 'cover.ndjson'), JSON.stringify({ cik: r.t }) + '\n'); return done({ read: 1, errors: 0 }); },
    'sec-new-shares-report.js': (a) => { put(path.join(arg(a, '--out'), 'new-shares.json'), {}); if (a.includes('--fetch')) put(arg(a, '--cache'), ''); return done({ withoutList: [], unread: 0 }); },
    'report-dates-report.js': (a) => { put(path.join(arg(a, '--out'), 'listings.json'), universeOf(a).map((r) => ({ ticker: r.t, cik: r.cik }))); put(path.join(arg(a, '--out'), 'report.json'), { asOf: arg(a, '--as-of') }); return done(); },
    'sic-sector-report.js': (a) => { put(path.join(arg(a, '--out'), 'report.json'), { asOf: arg(a, '--as-of') }); return done(); },
    'official-size-report.js': (a) => { put(path.join(arg(a, '--out'), 'listings.json'), JSON.parse(fs.readFileSync(path.join(arg(a, '--shares'), 'listings.json'))).map((r) => ({ ticker: r.t, evidence: { marketCap: { value: 1e9, priceDay: '2026-12-18' } }, price: { value: 10, currency: 'USD', day: '2026-12-18' } }))); put(path.join(arg(a, '--out'), 'report.json'), { asOf: arg(a, '--as-of') }); return done(); },
    'annual-report-readings-input.js': (a) => { put(arg(a, '--out'), { '0000000001': { readers: [{ accn: 'old' }] } }); return done(); },
    'official-admission-report.js': (a) => { const ok = new Set(zlib.gunzipSync(fs.readFileSync(path.join(arg(a, '--statements'), 'statements.ndjson.gz'))).toString().trim().split('\n').map(JSON.parse).filter((s) => s.status === 'ok').map((s) => s.cik)); assert.equal(arg(a, '--fetched-at'), arg(a, '--as-of')); put(path.join(arg(a, '--out'), 'listings.json'), JSON.parse(fs.readFileSync(path.join(arg(a, '--dates'), 'listings.json'))).map((r) => ({ ...r, admitted: ok.has(r.cik) && r.ticker !== 'ALFA', failedPoints: r.ticker === 'ALFA' ? [{ point: 'board', reasons: ['reading-of-another-report'] }] : ok.has(r.cik) ? [] : [{ point: 'period', reasons: ['x'] }] }))); put(path.join(arg(a, '--out'), 'report.json'), { asOf: arg(a, '--as-of') }); return done(); },
    'official-snapshot-shadow.js': (a) => { put(path.join(arg(a, '--out'), 'records.ndjson.gz'), gz(fs.readFileSync(path.join(arg(a, '--admission'), 'listings.json'), 'utf8'))); put(path.join(arg(a, '--out'), 'report.json'), { asOf: arg(a, '--as-of') }); return done(); },
    'official-eps-report.js': (a) => { put(arg(a, '--out'), { asOf: arg(a, '--as-of'), firms: Object.fromEntries(readGz(arg(a, '--records')).filter((l) => l.admitted).map((l) => [l.ticker, { value: 1, price: 10 }])) }); return done(); },
    'official-cash-balance.js': (a) => { put(arg(a, '--out'), { asOf: arg(a, '--as-of'), rows: list(path.dirname(arg(a, '--facts'))).length ? [] : null }); return done(); },
  };
  return async (name, args) => { log.push(name + (args.includes('--step') ? ' ' + arg(args, '--step') : '')); if (stopAt && log.length === stopAt) return { code: 3, out: '', err: 'budget' }; assert.ok(does[name], 'stand-in for ' + name); return does[name](args); };
}

const D1 = '2026-12-16', D2 = '2026-12-19', NOW = (day) => Date.parse(day + 'T12:00:00Z'), after = (day) => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
const SNAPS = fresh('snapshots'); for (const f of Object.values(FIRMS)) put(path.join(SNAPS, f.t + '.json'), '{}');
const input = (dir, asOf, more = {}) => { const { source, ...rest } = more, s = source || sec({ day: after(asOf) }); return collect({ dir, work: fresh('work'), asOf, now: () => NOW(after(asOf)), watch: WATCH, get: s.get, run: scripts(), snapshots: SNAPS, prices: 'prices.json', bulkFrom: 3, minTickers: 1, ...rest }); };
const files = (dir) => tree(dir, (n) => n === 'manifest.json');
const parts = async (inputs, asOf, more = {}) => { const out = path.join(TMP, 'parts-' + folders++), view = path.join(TMP, 'view.json'); put(view, '{}'); const run = scripts(more.scripts); await build({ inputs, out, asOf, snapshots: SNAPS, prices: 'prices.json', history: 'h', calendar: 'c', view, run: async (n, a) => (await run(n, a)).code, scriptExists: () => true, sameFx: () => true, log: () => {}, ...more }); return out; };
const packed = (partsDir, inputs, more = {}) => { const out = path.join(TMP, 'package-' + folders++); return { out, ...pack({ parts: partsDir, inputs, out, commit: COMMIT, first: 'yes', min: 1, maxOpen: 1, now: NOW('2027-01-15'), ...more }) }; };
/** Unpacks with the tar of the system, as the switch does. */
const unpack = (dir, pointer) => { const to = fresh('store'); const r = spawnSync('tar', ['-xzf', pointer.name, '-C', path.relative(dir, to).split(path.sep).join('/')], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return to; };

(async () => {
  const whole = fresh('whole');
  await check('seed: one run reads every firm; the list comes from the watch list and the ticker list of SEC', async () => {
    const r = await input(whole, D1);
    assert.deepEqual([r.complete, r.missing, r.open, r.stopped], [true, [], {}, null]);
    const m = loadManifest(whole);
    assert.deepEqual(m.list.rows.map((x) => x.t), ['ALFA', 'DELTA', 'HIKE', 'LATE', 'NIL', 'ZETA']); assert.deepEqual(m.list.unknown, ['GONE']);
    assert.deepEqual(m.firms['0000000001'].newest, { accn: accn(1, 2), form: '10-Q', filed: '2026-11-05', xbrl: true, inFacts: true });
    assert.equal(m.firms['0000000001'].facts.sha256, sha(fs.readFileSync(path.join(whole, 'sec/facts/0000000001.json.gz')))); assert.equal(m.firms['0000000001'].facts.day, '2026-12-17');
    assert.equal(m.firms['0000000005'].facts.sha256, null, 'a firm without facts is read, not open');
    assert.deepEqual(Object.keys(m.firms['0000000001'].reports), ['page ' + accn(1, 1), 'page ' + accn(1, 2)]);
    assert.deepEqual(list(path.join(whole, 'shares/fsn')).length, 12);
  });

  await check('seed in interrupted runs gives the same folder, wherever the budget ends', async () => {
    const total = sec({ day: after(D1) }), t = fresh('count'); await input(t, D1, { source: total });
    for (const at of [1, 3, 7, 9, 12, total.calls.length - 3]) {
      const dir = fresh('cut'), first = await input(dir, D1, { source: sec({ day: after(D1), budget: at }) });
      assert.deepEqual([first.complete, first.stopped], [false, 'stand-in budget'], 'budget ' + at);
      assert.ok(unfinished(loadManifest(dir), D1).length > 0);
      const second = await input(dir, D1);
      assert.equal(second.complete, true); assert.deepEqual(files(dir), files(whole), 'budget ' + at);
    }
    for (const stopAt of [2, 8, 30, 38, 41, 45]) {   // a fetch script that ends with the budget
      const dir = fresh('cut'), first = await input(dir, D1, { run: scripts({ stopAt }) });
      assert.deepEqual([stopAt, first.complete], [stopAt, false]);
      assert.equal((await input(dir, D1)).complete, true); assert.deepEqual(files(dir), files(whole));
    }
  });

  const delta = fresh('delta'), anew = fresh('anew');
  await check('delta reads only the firms of the index, an 8-K included, and equals a full reading byte by byte; so does the package', async () => {
    fs.cpSync(whole, delta, { recursive: true });
    const s = sec({ day: after(D2) }), r = await input(delta, D2, { source: s });
    assert.equal(r.complete, true); assert.deepEqual(r.open, {});
    const read = (kind) => s.calls.filter((u) => u.includes(kind + '/CIK')).map((u) => Number(/CIK(\d+)/.exec(u)[1])).sort();
    assert.deepEqual(read('submissions'), [2, 3, 4, 6]); assert.deepEqual(read('companyfacts'), [2, 3, 4], 'a report on own shares changes no facts');
    assert.ok(!s.calls.some((u) => u.endsWith('companyfacts.zip')), 'the archives are for the first reading');
    assert.equal((await input(anew, D2)).complete, true);
    assert.deepEqual(files(delta), files(anew));
    const a = packed(await parts(delta, D2), delta), b = packed(await parts(anew, D2), anew);
    assert.deepEqual([a.reasons, b.reasons], [[], []]);
    assert.deepEqual(a.pointer, b.pointer); assert.ok(fs.readFileSync(path.join(a.out, a.pointer.name)).equals(fs.readFileSync(path.join(b.out, b.pointer.name))));
    const store = unpack(a.out, a.pointer);
    assert.match(zlib.gunzipSync(fs.readFileSync(path.join(store, 'statements/statements.ndjson.gz'))).toString(), new RegExp(accn(3, 2)), 'the 8-K of the day is in the store');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(store, 'store.json'))).lapsedReadings, [{ ticker: 'ALFA', cik: '0000000001', read: 'old', onlyReason: true }]);
  });

  await check('an archive holds the filings up to the day before it was built, and the older of the two archives counts', async () => {
    for (const built of [{ facts: '2026-12-17', subs: '2026-12-17' }, { subs: '2026-12-17' }, { facts: '2026-12-17' }]) { const dir = fresh('built'); assert.deepEqual((await input(dir, D2, { source: sec({ day: after(D2), built }) })).open, {}); assert.deepEqual(files(dir), files(anew), JSON.stringify(built)); }
    const m = loadManifest(anew); assert.deepEqual(unfinished(m, D2), []); m.firms[pad(1)].through = D1; assert.deepEqual(unfinished(m, D2), ['firms not read: 1']);
  });

  await check('a report in the index that the facts or the filing list lack: the firm alone is refused, and comes back when it arrives', async () => {
    for (const fault of [{ lacks: [accn(4, 2)] }, { unlisted: [accn(4, 2)] }]) {
      const dir = fresh('open'); fs.cpSync(whole, dir, { recursive: true });
      const r = await input(dir, D2, { source: sec({ day: after(D2), ...fault }) });
      assert.equal(r.complete, true, 'one firm does not hold the store up'); assert.deepEqual(Object.keys(r.open), ['0000000004']); assert.match(r.open['0000000004'].reasons.firms, new RegExp('10-Q ' + accn(4, 2))); assert.deepEqual(list(path.join(dir, 'instances')), [], 'SEC has three days for the facts');
      const p = packed(await parts(dir, D2), dir); assert.deepEqual(p.reasons, []);
      const store = unpack(p.out, p.pointer), names = JSON.parse(fs.readFileSync(path.join(store, 'admission/listings.json'))).map((l) => l.ticker);
      assert.deepEqual(names, ['ALFA', 'DELTA', 'HIKE', 'NIL', 'ZETA']); assert.ok(JSON.parse(fs.readFileSync(path.join(store, 'store.json'))).open['0000000004']);
      // Still missing on the next call: it stays, with the day it was put there.
      const still = await input(dir, '2026-12-20', { source: sec({ day: '2026-12-21', ...fault }) });
      assert.equal(still.open['0000000004'].since, D2);
      const later = await input(dir, '2026-12-20', { source: sec({ day: '2026-12-21' }) });
      assert.deepEqual([later.complete, later.open], [true, {}]);
      assert.ok(JSON.parse(fs.readFileSync(path.join(await parts(dir, '2026-12-20'), 'admission/listings.json'))).some((l) => l.ticker === 'LATE' && l.admitted));
    }
  });
  await check('a printed page that does not come puts the firm on the list, and it is asked for again', async () => {
    const dir = fresh('page'); fs.cpSync(whole, dir, { recursive: true });
    const r = await input(dir, D2, { run: scripts({ noPage: [accn(2, 2)] }) });
    assert.deepEqual([r.complete, Object.keys(r.open)], [true, ['0000000002']]);
    const log = [], again = await input(dir, D2, { run: scripts({ log }) }); for (const n of ['filed-precision-report.js', 'sec-cover-text-fetch.js', 'sec-new-shares-report.js']) assert.ok(log.includes(n), n + ' looks at the firm that came back');
    assert.deepEqual([again.complete, again.open], [true, {}]); assert.deepEqual(files(dir), files(anew));
  });
  await check('a newest report that could not be read in full is fetched once more, and a cover month out of the window goes', async () => {
    const dir = fresh('once-more'), normal = scripts(), mark = path.join(dir, 'sec/face', pad(1), accn(1, 2), 'R9.htm.gz');
    const r = await input(dir, D1, { run: async (n, a) => { const x = await normal(n, a), f = path.join(arg(a, '--out') || '', 'report.json'); if (n !== 'sec-official-report.js') return x; put(f, { ...JSON.parse(fs.readFileSync(f)), newestNotRead: [{ cik: pad(1), accn: accn(1, 2), lacks: ['balance'] }] }); return { ...x, code: 1 }; } });
    assert.deepEqual(r.open, { [pad(1)]: { since: D1, reasons: { statements: 'newest report ' + accn(1, 2) + ' lacks balance' } } }); put(mark, 'x'); put(path.join(dir, 'shares/fsn/2025-01.json.gz'), gz({}));
    assert.deepEqual((await input(dir, D2)).open, {}); assert.equal(fs.existsSync(mark), false); assert.deepEqual(files(dir), files(anew));
  });
  await check('a filing whose printed pages are stored in part is read again, and the folder is not complete before', async () => {
    const dir = fresh('half'), source = sec({ day: after(D1) }), page = (cik, i, name) => path.join(dir, 'sec/face', pad(cik), accn(cik, i), name); await input(dir, D1, { source }); const whole = files(dir), facts = changedFiles(dir, loadManifest(dir), [pad(1)]);
    assert.deepEqual([facts, halfStored(dir, pad(1))], [[], []]);
    fs.rmSync(page(1, 2, 'R2.htm.gz')); fs.rmSync(page(2, 1, 'FilingSummary.xml.gz')); put(path.join(dir, 'sec/breakdown', pad(3), accn(3, 1), 'FilingSummary.xml.gz'), gz(SUMMARY));   // the loader would take a breakdown in part for a whole one
    assert.deepEqual([1, 2, 3].map((c) => halfStored(dir, pad(c))), [[['face', accn(1, 2)]], [['face', accn(2, 1)]], [['breakdown', accn(3, 1)]]]); assert.deepEqual(changedFiles(dir, loadManifest(dir), [pad(1)]), ['face/' + pad(1) + '/' + accn(1, 2)], 'the build refuses it as well');
    const cut = await input(dir, D1, { source, run: scripts({ stopAt: 1 }) }); assert.equal(cut.complete, false); assert.ok(cut.missing.includes('pages')); assert.equal((await input(dir, D1, { source })).complete, true); assert.deepEqual(files(dir), whole);
    // A page that never comes: the script calls the filing read, the reading does not.
    const lying = scripts(), run = async (n, a) => { const r = await lying(n, a); if (n === 'sec-statement-fetch.js' && fs.existsSync(page(1, 2, 'R2.htm.gz'))) fs.rmSync(page(1, 2, 'R2.htm.gz')); return r; }; fs.rmSync(page(1, 2, 'R2.htm.gz'));
    const r = await input(dir, D1, { source, run }); assert.deepEqual([r.complete, r.open], [true, { [pad(1)]: { since: D1, reasons: { pages: 'printed pages stored in part: ' + accn(1, 2) } } }], 'the firm alone goes out, with its reason');
  });
  await check('a report that never reaches the facts is read from its own XBRL file after three days', async () => {
    const dir = fresh('never'), r = await input(dir, '2026-12-22', { source: sec({ day: '2026-12-23', lacks: [accn(4, 2)] }) });
    assert.ok(fs.existsSync(path.join(dir, 'instances/0000000004', accn(4, 2) + '.xml.gz'))); assert.match(r.open['0000000004'].reasons.statements, /lacks figures/, 'the stand-in reader takes no XBRL file, so it says so');
  });
  await check('a failure that no firm can be found for, or that a script does not name, stops the run', async () => {
    const normal = scripts(), as = (script, answer) => input(fresh('mute'), D1, { run: async (n, a) => { const r = await normal(n, a); return n === script ? { code: 1, out: '', err: '', ...answer } : r; } }), out = (o) => JSON.stringify(o) + '\n';
    await assert.rejects(as('sec-statement-fetch.js', { out: out({ failed: ['https://www.sec.gov/other 404'] }) }), /names no firm of the list: https/);
    await assert.rejects(as('sec-statement-fetch.js', { out: out({ failed: [] }) }), /sec-statement-fetch.js ended with 1 and names no reason/);
    await assert.rejects(as('sec-new-shares-report.js', { out: out({ withoutList: [], unread: 0 }) }), /sec-new-shares-report.js ended with 1 and names no reason/);
    await assert.rejects(as('sec-cover-text-fetch.js', { out: out({ read: 1, errors: 2 }), err: '0000000001 acc HTTP 404\n' }), /2 cover texts not read, 1 named/);
    const dir = fresh('cover'), asked = [], seeing = (answer) => async (n, a) => { if (n === 'sec-official-shares-report.js') asked.push(JSON.parse(fs.readFileSync(arg(a, '--universe'))).rows.some((r) => r.t === 'ALFA')); const r = await normal(n, a); return n === 'sec-cover-text-fetch.js' ? { ...r, ...answer } : r; };
    const named = await input(dir, D1, { run: seeing({ code: 1, out: out({ read: 1, errors: 1 }), err: '0000000001 acc HTTP 404\n' }) }); assert.match(named.open['0000000001'].reasons['cover-texts'], /HTTP 404/); assert.deepEqual(asked, [true, false]);
    assert.deepEqual((await input(dir, D1, { run: seeing({}) })).open, {}); assert.deepEqual(asked.slice(2), [true, true], 'it is asked for again before the reason goes');
    const log = []; await input(dir, D1, { run: scripts({ log }) }); assert.deepEqual(log, [], 'and a finished folder is left alone');
  });
  await check('no index for the day: not complete; a day without index is believed only when a later one is there', async () => {
    const dir = fresh('index'); fs.cpSync(whole, dir, { recursive: true });
    const r = await input(dir, '2026-12-18', { source: sec({ day: '2026-12-19', noIndex: ['2026-12-18'] }) });
    assert.equal(r.complete, false); assert.match(r.stopped, /index of 2026-12-18 is not published/);
    const shut = fresh('shut'); fs.cpSync(whole, shut, { recursive: true });
    assert.equal((await input(shut, '2026-12-18', { source: sec({ day: '2026-12-19', noIndex: ['2026-12-17'] }) })).complete, true); assert.deepEqual(loadManifest(shut).notes.daysWithoutIndex, ['2026-12-17']);
    await assert.rejects(input(dir, D2, { source: sec({ day: after(D2), refuse: /submissions/ }) }), /stand-in refusal/, 'a refusal is an error, never "nothing filed"');
    await assert.rejects(input(dir, D2, { now: () => NOW(D2) }), /is not over/); await assert.rejects(input(delta, D1), /does not go back/);
    assert.deepEqual([dayIsOver('2026-12-19', Date.parse('2026-12-20T04:59:00Z')), dayIsOver('2026-12-19', Date.parse('2026-12-20T05:00:00Z'))], [false, true]);
  });
  await check('one ticker with two firms is left out, not guessed', () => assert.deepEqual(listOf([{ ticker: 'X', name: 'x' }, { ticker: 'Y', name: 'y' }], [{ cik_str: 1, ticker: 'X' }, { cik_str: 2, ticker: 'X' }, { cik_str: 3, ticker: 'Y' }]), { ciks: { '0000000003': ['Y'] }, rows: [{ t: 'Y', n: 'y', b: 'watch-list' }], unknown: ['X'], ambiguous: ['X'] }));

  await check('the limiter: a gap, one budget over two readers, a growing pause after refusals and an end', async () => {
    const file = path.join(fresh('net'), 'net.json'); let t = 1e6; const waits = [], clock = { now: () => t, sleep: async (ms) => { waits.push(ms); t += ms; } };
    startBudget(file, { minutes: 60, requests: 5, now: t });
    const a = limiter(file, clock), b = limiter(file, clock);
    await a.slot(); await b.slot(); await a.slot(); assert.deepEqual(waits, [150, 150]);
    a.answered(200); await b.slot(); await b.slot(); await assert.rejects(a.slot(), (e) => e instanceof NetStop && e.why === 'budget');
    startBudget(file, { minutes: 60, requests: 99, now: t }); waits.length = 0; let sent = 0;
    const answers = [403, 429, 200, 503, 0, 500, 403], get = reader(limiter(file, clock), 'agent', async () => { const status = answers[sent++]; if (!status) throw new Error('no line'); return { status, headers: new Map(), arrayBuffer: async () => new ArrayBuffer(0) }; });
    assert.equal((await get('https://www.sec.gov/x')).status, 200); assert.deepEqual(waits.slice(0, 2), [30000, 60000]);
    await assert.rejects(get('https://www.sec.gov/x'), (e) => e.why === 'refused'); assert.equal(sent, 7, 'four refusals in a row end the run');
    startBudget(file, { minutes: 1, requests: 99, now: t }); limiter(file, clock).answered(403); limiter(file, clock).answered(403); await assert.rejects(limiter(file, clock).slot(), /time of this run/, 'no waiting beyond the budget');
    startBudget(file, { minutes: 60, requests: 9, now: t }); await assert.rejects(reader(limiter(file, clock), 'agent', async () => ({ status: 200, headers: new Map(), arrayBuffer: async () => new ArrayBuffer(3) }))('https://www.sec.gov/x', { range: [0, 0] }), /not delivered as asked/);
    // The same limiter in a process of its own: an empty budget ends it with 3.
    startBudget(file, { minutes: 60, requests: 0 });
    const child = (code) => spawnSync(process.execPath, ['-r', path.join(__dirname, '../lib/official-store-net.js'), '-e', code], { env: { ...process.env, OFFICIAL_STORE_NET: file }, encoding: 'utf8' });
    assert.equal(child("fetch('http://127.0.0.1:9/')").status, 3); assert.equal(child("require('node:https').get('https://127.0.0.1:9/', {}, () => {}).setTimeout(5, () => {})").status, 3);
  });

  await check('the contact goes to SEC only, over no redirect, and into no message', async () => {
    const file = path.join(fresh('net'), 'net.json'), seen = [], answer = (status) => async (url, o) => { seen.push([url, o.redirect]); return { status, headers: new Map(), arrayBuffer: async () => new ArrayBuffer(0) }; };
    startBudget(file, { minutes: 60, requests: 99 }); const quick = () => limiter(file, { now: Date.now, sleep: async () => { startBudget(file, { minutes: 60, requests: 99 }); } });
    for (const url of ['https://other.example/x', 'http://www.sec.gov/x', 'https://sec.gov.other.example/', 'https://notsec.gov/', 'https://www.sec.gov@other.example/']) await assert.rejects(reader(quick(), 'agent', answer(200))(url), /the contact goes to sec.gov only/, url);
    assert.deepEqual(seen, [], 'nothing was sent');
    await assert.rejects(reader(quick(), 'agent', answer(302))('https://data.sec.gov/x'), /redirect refused/); assert.deepEqual(seen, [['https://data.sec.gov/x', 'manual']]);
    startBudget(file, { minutes: 600, requests: 99, now: 1 }); let t = 1; const secret = 'Dummy PROBE\nsecond';
    await assert.rejects(reader(limiter(file, { now: () => t += 1, sleep: async (ms) => { t += ms; } }), secret)('https://www.sec.gov/x'), (e) => e.why === 'refused' && !e.message.includes('PROBE') && /TypeError/.test(e.message)); assert.ok(!fs.readFileSync(file, 'utf8').includes('PROBE'));
    const { assertSecContact } = require('../lib/sec-user-agent.js'), was = process.env.SEC_CONTACT;
    try { process.env.SEC_CONTACT = 'Dummy PROBE@example.com\nsecond'; assert.throws(assertSecContact, (e) => /Steuerzeichen/.test(e.message) && !e.message.includes('PROBE')); process.env.SEC_CONTACT = ' Dummy PROBE@example.com\n'; assert.equal(assertSecContact(), 'Dummy PROBE@example.com'); } finally { if (was === undefined) delete process.env.SEC_CONTACT; else process.env.SEC_CONTACT = was; }
    // The scripts behind the limiter: a stand-in for the line below it says what would have been sent.
    const stub = path.join(fresh('stub'), 's.js'), child = (code) => { startBudget(file, { minutes: 60, requests: 9 }); const r = spawnSync(process.execPath, ['-r', stub, '-r', path.join(__dirname, '../lib/official-store-net.js'), '-e', code], { env: { ...process.env, OFFICIAL_STORE_NET: file, SEC_CONTACT: 'Dummy PROBE@example.com' }, encoding: 'utf8' }); return [r.status, r.stdout.trim(), /PROBE/.test(r.stderr)]; };
    put(stub, "globalThis.fetch = async (u, o = {}) => { console.log(String(u) + ' ' + (o.redirect || 'follow')); return new Response('x'); }; require('node:https').get = (u) => { console.log('get ' + u); process.exit(0); };");
    const own = "{ headers: { 'User-Agent': process.env.SEC_CONTACT } }";
    assert.deepEqual(child("fetch('https://other.example/', " + own + ")"), [1, '', false]); assert.deepEqual(child("require('node:https').get('https://other.example/', " + own + ", () => {})"), [1, '', false]);
    assert.deepEqual(child("fetch('https://www.sec.gov/x', " + own + ")"), [0, 'https://www.sec.gov/x manual', false]); assert.deepEqual(child("require('node:https').get('https://www.sec.gov/x', " + own + ", () => {})"), [0, 'get https://www.sec.gov/x', false]);
    assert.deepEqual(child("fetch('https://www.ecb.europa.eu/x')"), [0, 'https://www.ecb.europa.eu/x follow', false], 'a request without the contact goes as before');
  });

  await check('a name of SEC that is none: the firm is refused alone and named, a bad CIK ends the reading', async () => {
    const dir = fresh('names'), source = sec({ day: after(D1) }), evil = '../../../x', bent = { ...source, get: async (url, o) => { const r = await source.get(url, o); return /submissions\/CIK0000000002/.test(url) ? { ...r, body: Buffer.from(r.body.toString().replaceAll(accn(2, 1), evil)) } : r; } };
    const first = await input(dir, D1, { source: bent, bulkFrom: 99 }); assert.match(first.open['0000000002'].reasons.names, /unusable accession numbers in the filing list: \["\.\.\/\.\.\/\.\.\/x"\]/); assert.deepEqual(Object.keys(first.open), ['0000000002']); assert.equal(loadManifest(dir).firms['0000000002'].newest, null);
    assert.deepEqual((await input(dir, D1, { source })).open, {}, 'and comes back with a sound list');
    assert.throws(() => listOf([], [{ cik_str: '../1', ticker: 'X' }]), /unusable CIK for "X"/); assert.throws(() => listOf([], [{ cik_str: 12345678901, ticker: 'X' }]), /unusable CIK/);
  });

  const good = await parts(anew, D2).catch((e) => { failed++; console.log('FAIL parts ' + e.stack); });
  await check('build: stops at an open input, another day, a red script, a missing cash step and a changed file', async () => {
    const cut = fresh('cut'); await input(cut, D1, { source: sec({ day: after(D1), budget: 9 }) });
    await assert.rejects(parts(cut, D1), /not complete/); await assert.rejects(parts(anew, D1), /not complete for 2026-12-16/);
    const run = scripts(), as = (script, change) => parts(anew, D2, { run: async (n, a) => { const r = await run(n, a); return n === script ? change(a) : r.code; } });
    await assert.rejects(as('sic-sector-report.js', () => 1), /part sector: sic-sector-report.js ended with 1/);
    await assert.rejects(as('sic-sector-report.js', () => null), /part sector/, 'a killed script is no finished one');
    await assert.rejects(as('official-size-report.js', (a) => { put(path.join(arg(a, '--out'), 'report.json'), { asOf: D1 }); return 0; }), /part size is of 2026-12-16/);
    await assert.rejects(parts(anew, D2, { scriptExists: () => false }), /part cash: scripts\/official-cash-balance.js is not in this checkout/); await assert.rejects(parts(anew, D2, { view: undefined }), /part cash: --view is missing/);
    const stopped = fresh('no-cash'); await assert.rejects(parts(anew, D2, { out: stopped, view: undefined }), /part cash/); assert.ok(Array.isArray(JSON.parse(fs.readFileSync(path.join(stopped, 'build.json'))).lapsedReadings), 'the lapsed readings are named all the same');
    await assert.rejects(parts(anew, D2, { sameFx: () => false }), /official-fx.json is not the table/);
    const bent = fresh('bent'); fs.cpSync(anew, bent, { recursive: true }); put(path.join(bent, 'sec/facts/0000000001.json.gz'), gz('{}'));
    await assert.rejects(parts(bent, D2), /differ from its manifest: 1, first facts\/0000000001/);
    const less = fresh('snapshots'); fs.cpSync(SNAPS, less, { recursive: true }); fs.rmSync(path.join(less, 'ZETA.json'));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(await parts(anew, D2, { snapshots: less }), 'build.json'))).withoutSnapshot, ['ZETA']);
    const order = steps({ inputs: anew, out: 'o', asOf: D2, snapshots: 's', prices: 'p', history: 'h', calendar: 'c', view: 'v' });
    for (const [, script] of order) if (script !== 'official-cash-balance.js') assert.ok(fs.existsSync(path.join(__dirname, '../scripts', script)), script);
  });

  await check('package: every refusal names itself and nothing is written', async () => {
    const first = packed(good, anew), before = unpack(first.out, first.pointer);
    const refused = (reason, { change = () => {}, inputs = anew, more = {} } = {}) => { const p = fresh('bad'); fs.cpSync(good, p, { recursive: true }); change((n, f) => { const file = path.join(p, n), x = JSON.parse(fs.readFileSync(file)); put(file, f(x) || x); }, p); const r = packed(p, inputs, more); assert.ok(r.reasons.some((x) => x.startsWith(reason + ':')), reason + ' in ' + JSON.stringify(r.reasons)); assert.deepEqual([r.pointer, fs.existsSync(r.out)], [null, false], reason); return r.reasons; };
    for (const f of FILES.filter((x) => !['ciks.json', 'official-fx.json'].includes(x))) refused('part-missing', { change: (_e, p) => fs.rmSync(path.join(p, f)) });
    refused('part-missing', { change: (_e, p) => fs.rmSync(path.join(p, 'build.json')) }); refused('part-missing', { change: (_e, p) => put(path.join(p, 'cash.json'), '') });
    for (const f of ['admission/report.json', 'cash.json', 'dates/report.json', 'eps.json', 'size/report.json', 'statements/report.json']) refused('part-of-another-day', { change: (edit) => edit(f, (x) => { x.asOf = D1; }) });
    refused('part-of-another-day', { change: (edit) => edit('rounding/report.json', (x) => { x.input.asOf = D1; }) });
    refused('part-not-complete', { change: (_e, p) => put(path.join(p, 'admission/NOT-CURRENT.txt'), 'x') }); refused('part-not-complete', { change: (edit) => edit('statements/report.json', (x) => { x.newestNotRead = [{}]; }) }); refused('part-not-complete', { change: (_e, p) => put(path.join(p, 'eps.json'), '{"asOf"') });
    refused('inputs-not-complete', { inputs: whole });
    const open = fresh('inputs'); fs.cpSync(anew, open, { recursive: true }); const m = loadManifest(open); m.open['0000000002'] = { since: D2, reasons: { firms: 'x' } }; put(path.join(open, 'manifest.json'), m);
    refused('inputs-changed-since-the-build', { inputs: open }); refused('open-firm-admitted', { inputs: open });
    delete m.steps.events; put(path.join(open, 'manifest.json'), m); assert.match(refused('inputs-not-complete', { inputs: open }).join(), /events/);
    refused('price-differs', { change: (edit) => edit('eps.json', (x) => { x.firms.DELTA.price = 10.01; }) }); refused('price-differs', { change: (edit) => edit('size/listings.json', (x) => { x.find((l) => l.ticker === 'DELTA').price.day = '2026-12-17'; }) }); // the market value cannot rest on a later close than the price
    refused('price-differs', { change: (edit) => edit('size/listings.json', (x) => { delete x.find((l) => l.ticker === 'DELTA').price; }) });
    refused('eps-of-other-firms', { change: (edit) => edit('eps.json', (x) => { delete x.firms.DELTA; }) });
    refused('too-many-open-firms', { inputs: open, more: { maxOpen: 0.1 } }); refused('too-few-firms', { more: { min: 5 } }); refused('no-store-before', { more: { first: undefined } }); refused('commit-missing', { more: { commit: 'main' } }); refused('day-not-over', { more: { now: NOW(D2) } });
    const old = (change) => { const d = fresh('before'); fs.cpSync(before, d, { recursive: true }); const s = JSON.parse(fs.readFileSync(path.join(d, 'store.json'))); s.asOf = D1; change(s, d); put(path.join(d, 'store.json'), s); return { more: { first: undefined, before: d } }; };
    refused('older-than-the-store-before', old((s) => { s.asOf = D2; })); refused('far-fewer-firms-than-before', old((s) => { s.admitted = 5; }));
    assert.match(refused('newest-period-went-back', old((_s, d) => { const f = path.join(d, 'statements/statements.ndjson.gz'); put(f, gz(zlib.gunzipSync(fs.readFileSync(f)).toString().replace('"end":"2026-11-30"', '"end":"2026-12-05"'))); })).join(), /0000000002 2026-12-05 -> 2026-11-30/);
    assert.throws(() => packed(good, anew, old((s) => { delete s.admitted; }).more), /names no day or no number of admitted firms/);
    assert.deepEqual(packed(good, anew, old(() => {}).more).reasons, [], 'and the plain next store goes through');
    // WSO on 2026-12-19: the second share class was last traded a day before the first. The value names the older day, the listing its own.
    const two = fresh('two-classes'); fs.cpSync(good, two, { recursive: true }); const sizes = JSON.parse(fs.readFileSync(path.join(two, 'size/listings.json'))); sizes.find((l) => l.ticker === 'DELTA').evidence.marketCap.priceDay = '2026-12-17'; put(path.join(two, 'size/listings.json'), sizes);
    assert.deepEqual(packed(two, anew).reasons, []); assert.deepEqual(checkParts({ parts: two, inputs: anew, first: 'yes', min: 1, now: NOW('2027-01-15') }).store.olderClassPrice, ['DELTA']);
    assert.match(pack({ parts: good, inputs: anew, out: first.out, commit: COMMIT, first: 'yes', min: 1, now: NOW('2027-01-15') }).reasons.join(), /archive-already-there/);
  });

  await check('package: dated name, pointer, same bytes on a second packing, and a damaged copy is found', () => {
    const a = packed(good, anew), b = packed(good, anew), file = path.join(a.out, a.pointer.name);
    assert.equal(a.pointer.name, 'official-store-' + D2 + '.tar.gz'); assert.deepEqual(a.pointer, JSON.parse(fs.readFileSync(path.join(a.out, 'official-store.json')))); assert.deepEqual(a.pointer, b.pointer);
    assert.deepEqual(Object.keys(a.pointer), ['schema', 'name', 'asOf', 'sha256', 'size', 'commit']); assert.equal(fs.readFileSync(file + '.sha256', 'utf8'), a.pointer.sha256 + '  ' + a.pointer.name + '\n');
    const x = [['b', Buffer.from('2')], ['a/c', Buffer.from('1')]]; assert.ok(tar(x).equals(tar([...x].reverse()))); assert.deepEqual([...gzip(Buffer.from('1')).subarray(4, 10)], [0, 0, 0, 0, 2, 255]);
    const pointer = path.join(a.out, 'official-store.json'); assert.deepEqual(verify(file, pointer), []); fs.appendFileSync(file, 'x'); assert.deepEqual(verify(file, pointer), ['size', 'sha256']);
  });

  await check('32 real listings, packed and unpacked: the real readers take the package', async () => {
    const F = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures/official-poison/firms.json.gz')))), asOf = F.asOf, inputs = fresh('real-inputs'), p = fresh('real-parts'), raw = fresh('raw');
    fs.cpSync(anew, inputs, { recursive: true });
    put(path.join(inputs, 'ciks.json'), { ...F.ciks, fetchedAt: asOf + 'T23:59:59.000Z' }); fs.copyFileSync(path.join(__dirname, '../external-data/official-fx.json'), path.join(inputs, 'official-fx.json'));
    for (const [t, s] of Object.entries(F.raw)) put(path.join(raw, safeSnapshotFilename(t)), s);
    const price = (t) => F.raw[t]?.price?.regularMarketPrice ?? null, admitted = F.admission.filter((l) => l.admitted);
    put(path.join(p, 'statements/statements.ndjson.gz'), gz(F.statements.map((s) => JSON.stringify(s)).join('\n') + '\n')); put(path.join(p, 'statements/report.json'), { asOf, errors: [], newestNotRead: [] });
    put(path.join(p, 'dates/listings.json'), F.dates); put(path.join(p, 'dates/report.json'), { asOf }); put(path.join(p, 'admission/listings.json'), F.admission); put(path.join(p, 'admission/report.json'), { asOf }); put(path.join(p, 'size/report.json'), { asOf });
    put(path.join(p, 'size/listings.json'), F.size.map((l) => ({ ...l, price: { value: price(l.ticker), currency: 'USD', day: l.evidence.marketCap.priceDay || '2026-12-18' } }))); put(path.join(p, 'rounding/changes.csv'), 'ticker,line,kind,end,change,amount,why\n'); put(path.join(p, 'rounding/report.json'), { input: { asOf } });
    put(path.join(p, 'eps.json'), { asOf, firms: Object.fromEntries(admitted.map((l) => [l.ticker, { value: null, reason: 'no-newest-report', price: price(l.ticker) }])) }); put(path.join(p, 'cash.json'), { asOf, rows: [] });
    put(path.join(p, 'build.json'), { asOf, listings: 32, open: {}, withoutSnapshot: [], lapsedReadings: [] });
    const r = packed(p, inputs, { min: 20 }); assert.deepEqual(r.reasons, []);
    const store = unpack(r.out, r.pointer), at = (n) => path.join(store, n); assert.equal(JSON.parse(fs.readFileSync(at('store.json'))).admitted, admitted.length);
    const { records } = await assemble({ asOf, snapshots: raw, statements: at('statements'), dates: at('dates'), size: at('size'), admission: at('admission'), rounding: at('rounding'), ciks: at('ciks.json') });
    put(at('records.ndjson.gz'), gz(records.map((x) => JSON.stringify(x)).join('\n')));
    const manifest = await writeCorpus({ records: at('records.ndjson.gz'), raw, out: path.join(TMP, 'corpus'), eps: at('eps.json'), cash: at('cash.json'), day: asOf, asOf, min: 20 });
    assert.equal(manifest.n_eingang_snapshots, admitted.length);
  });

  await check('readings: the step for the gate names the firms outside the list and gives the rest unchanged', () => {
    const { forAdmissionGate } = require('../lib/annual-report-readings.js'), all = forAdmissionGate(JSON.parse(fs.readFileSync(path.join(__dirname, '../configs/annual-report-readings.json')))), two = Object.keys(all).slice(0, 2), d = path.join(fresh('readings'), 'd.json'), out = path.join(fresh('readings'), 'r.json');
    put(d, [...two, '0000000007'].map((cik) => ({ ticker: cik, cik })));
    const r = spawnSync(process.execPath, [path.join(__dirname, '../scripts/annual-report-readings-input.js'), '--dates', d, '--out', out], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(out)), Object.fromEntries(two.map((c) => [c, all[c]]))); assert.equal(JSON.parse(r.stdout).ofOtherFirms.length, Object.keys(all).length - 2);
  });

  await check('workflow: off by default, one group, pinned actions, publishing apart and only from main, no commit', () => {
    const yml = fs.readFileSync(path.join(__dirname, '../.github/workflows/official-store.yml'), 'utf8').replace(/\r\n/g, '\n'), jobs = Object.fromEntries(yml.split('\njobs:\n')[1].split(/^ {2}(?=[a-z]+:$)/m).filter(Boolean).filter((b) => /^[a-z]+:\n/.test(b)).map((b) => [b.split(':')[0], b]));
    assert.deepEqual(Object.keys(jobs), ['build', 'tidy', 'publish']);
    assert.match(jobs.build, /^ {4}if: github\.event_name == 'workflow_dispatch' \|\| vars\.W17_STORE == '1'$/m); assert.match(jobs.publish, /^ {4}if: inputs\.publish == true && github\.ref == 'refs\/heads\/main' && /m);
    assert.match(yml, /publish:\n(?: {8}.*\n)*? {8}default: false/); assert.match(yml, /\npermissions:\n {2}contents: read\n\n/); assert.match(yml, /\nconcurrency:\n {2}group: official-store\n/);
    assert.deepEqual([...yml.matchAll(/^ +(contents|actions): write/gm)].map((x) => x[1]), ['actions', 'contents']); assert.match(jobs.tidy, /actions: write/); assert.match(jobs.publish, /contents: write/);
    const uses = [...yml.matchAll(/uses: (\S+)/g)].map((x) => x[1]); assert.ok(uses.length >= 7 && uses.every((u) => /^actions\/[\w/-]+@[0-9a-f]{40}$/.test(u))); assert.doesNotMatch(yml, /git (push|commit)/);
    const daily = fs.readFileSync(path.join(__dirname, '../.github/workflows/daily-pull.yml'), 'utf8'); for (const u of uses) assert.ok(daily.includes(u), u + ' is the pin of the daily pull');
    const steps_ = Object.values(jobs).flatMap((j) => j.split(/^ {6}- name: /m).slice(1)), holding = (what) => steps_.filter((s) => s.includes(what)).map((s) => s.split('\n')[0]);
    assert.ok(Object.values(jobs).every((j) => !/^ {4}env:/m.test(j)) && !/^env:/m.test(yml), 'no secret for a whole job'); assert.deepEqual(holding('secrets.'), ['Read what is new']);
    assert.deepEqual(holding('github.token'), ['Find the data day and its snapshots', 'Check and pack', 'Keep the two newest input folders', 'Publish the archive, read it back, then move the pointer']);
    assert.match(jobs.build, /--json databaseId,event --jq '\[\.\[\] \| select\(\.event == "schedule" or \.event == "workflow_dispatch"\)\]\[0\]/); assert.match(jobs.tidy, /gh cache list --ref "\$GITHUB_REF" --key official-store-inputs-v1- /);
    assert.match(jobs.build, /=~ \^\[0-9\]\{1,3\}\$ \]\] \|\| \[ "\$MINUTES" -gt 280 \]/); assert.ok(Number(/timeout-minutes: (\d+)/.exec(jobs.build)[1]) >= 280 + 60, 'an hour for build and saving');
    assert.ok(jobs.publish.indexOf('--verify') < jobs.publish.lastIndexOf('official-store.json --clobber') && jobs.publish.split('--clobber').length === 2, 'the pointer goes last and is the only file written over');
  });

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('official-store: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
