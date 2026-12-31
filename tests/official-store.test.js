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
const { openStore } = require('./official-store-step.js');
const { publishedDay } = require('../scripts/official-store-day.js');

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
 * stub: days whose index has its head and no row.
 * partly: accession numbers of which the facts hold a single note only.
 * lacks: accession numbers missing in the facts; unlisted: missing in the filing list; budget: requests until the run has to stop.
 */
function sec({ day, partly = [], lacks = [], unlisted = [], budget = Infinity, noIndex = [], refuse = null, built = {}, stub = [] }) {
  const shown = (cik, to) => FIRMS[cik].filings.map(([form, filed, period], i) => ({ form, filed, period, accn: accn(cik, i + 1) })).filter((f) => f.filed <= to);
  const subs = (cik, to) => { const f = shown(cik, to).filter((x) => !unlisted.includes(x.accn)).reverse(); return JSON.stringify({ cik: pad(cik), name: FIRMS[cik].t, filings: { files: [], recent: { form: f.map((x) => x.form), filingDate: f.map((x) => x.filed), reportDate: f.map((x) => x.period), accessionNumber: f.map((x) => x.accn), isXBRL: f.map((x) => (/^10-/.test(x.form) ? 1 : 0)), isInlineXBRL: f.map((x) => (/^10-/.test(x.form) ? 1 : 0)), primaryDocument: f.map(() => 'd.htm'), items: f.map(() => '') } } }); };
  const facts = (cik, to) => { const f = shown(cik, to).filter((x) => /^10-/.test(x.form) && !lacks.includes(x.accn)); const row = (x) => ({ end: x.period, val: 1000 + cik, accn: x.accn, form: x.form, filed: x.filed }), whole = f.filter((x) => !partly.includes(x.accn)); return f.length ? JSON.stringify({ cik, facts: { 'us-gaap': { Revenues: { units: { USD: f.map(row) } }, Assets: { units: { USD: whole.map(row) } }, NetIncomeLoss: { units: { USD: whole.map((x) => ({ start: x.period.slice(0, 5) + '01-01', ...row(x) })) } } } } }) : null; };
  const before = (d) => new Date(Date.parse(d) - 86400000).toISOString().slice(0, 10), calls = [];
  const archive = (text, d) => zip(Object.keys(FIRMS).map((c) => ['CIK' + pad(c) + '.json', text(Number(c), before(d))]).filter(([, x]) => x));
  const index = (d) => 'Company Name'.padEnd(20) + 'Form Type   CIK         Date Filed  File Name\n' + '-'.repeat(60) + '\n' + (stub.includes(d) ? '' : 'OTHER'.padEnd(20) + '8-K'.padEnd(12) + '999'.padEnd(12) + d.replace(/-/g, '') + '    edgar/data/999/0000000999-26-000001.txt\n') + Object.keys(stub.includes(d) ? {} : FIRMS).flatMap((c) => shown(Number(c), d).filter((f) => f.filed === d).map((f) => FIRMS[c].t.padEnd(20) + f.form.padEnd(12) + c.padEnd(12) + d.replace(/-/g, '') + '    edgar/data/' + c + '/' + f.accn + '.txt\n')).join('');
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
    'sec-instance-fetch.js': (a) => { for (const f of JSON.parse(fs.readFileSync(arg(a, '--filings')))) { const own = path.join(arg(a, '--out'), f.cik, f.accn); put(own + '.xml.gz', gz('<xbrl/>')); put(own + '.json', f); } return done({ failed: [] }); },
    'sec-statement-fetch.js': (a) => {
      const bad = [], broken = a.includes('--breakdowns');
      if (!broken) for (const l of JSON.parse(fs.readFileSync(arg(a, '--listings')))) for (const r of reports(arg(a, '--sec'), l.cik, arg(a, '--as-of'))) { if (noPage.includes(r.accn)) bad.push('https://www.sec.gov/Archives/edgar/data/' + Number(l.cik) + '/x/R2.htm 404'); else { const d = path.join(arg(a, '--sec'), 'face', l.cik, r.accn); put(path.join(d, 'FilingSummary.xml.gz'), gz(SUMMARY)); put(path.join(d, 'R2.htm.gz'), gz('page ' + r.accn)); } }
      return { ...done({ failed: bad }), code: bad.length ? 1 : 0 };
    },
    'sec-share-events-fetch.js': (a) => { const s = arg(a, '--step'), f = (n) => path.join(arg(a, '--cache'), n); if (s === 'late') put(f('late.json.gz'), gz({ withoutInstance: [] })); if (s === 'search') put(f('search.json.gz'), gz({ asOf: arg(a, '--as-of') })); if (s === 'receipts') put(f('receipts.json'), '{}'); if (s === 'events') put(f('events.json.gz'), gz({ missing: [] })); return done(); },
    'sec-official-report.js': (a) => {
      const lines = [], rows = [], unread = [], asOf = arg(a, '--as-of');
      for (const r of universeOf(a)) {
        const all = reports(arg(a, '--sec'), r.cik, asOf).sort((x, y) => (x.end < y.end ? 1 : -1)), top = all[0], filings = readGz(path.join(arg(a, '--sec'), 'subs', r.cik + '.json.gz')).filings.recent, own = filings.form.findIndex((f, i) => /^10-/.test(f) && filings.filingDate[i] <= asOf);   // like the real one: only a report of a later period counts as unread
        if (top && !fs.existsSync(path.join(arg(a, '--sec'), 'face', r.cik, top.accn))) unread.push({ cik: r.cik, accn: top.accn, lacks: ['income'] });
        if (own >= 0 && !(filings.reportDate[own] <= top?.end) && !all.some((x) => x.accn === filings.accessionNumber[own])) unread.push({ cik: r.cik, accn: filings.accessionNumber[own], lacks: ['figures'] });
        lines.push(JSON.stringify({ cik: r.cik, asOf, status: top ? 'ok' : 'no-companyfacts', newest: top ? { end: top.end, form: top.form, filed: top.filed, accn: top.accn } : null, quarters: top ? [{ end: top.end, revenue: { value: 1000 } }] : [], filings: filings.accessionNumber.filter((_x, i) => filings.filingDate[i] <= asOf && filings.form[i] !== '4') }));
        rows.push({ ticker: r.t, cik: r.cik });
      }
      put(path.join(arg(a, '--out'), 'statements.ndjson.gz'), gz(lines.join('\n') + '\n')); put(path.join(arg(a, '--out'), 'listings.json'), rows); put(path.join(arg(a, '--out'), 'report.json'), { asOf, errors: [], newestNotRead: unread });
      return { ...done(), code: unread.length ? 1 : 0 };
    },
    'filed-precision-report.js': (a) => { const o = (n) => path.join(arg(a, '--out'), n); put(o('report.json'), { input: { asOf: JSON.parse(fs.readFileSync(path.join(arg(a, '--statements'), 'report.json'))).asOf, firms: zlib.gunzipSync(fs.readFileSync(path.join(arg(a, '--statements'), 'statements.ndjson.gz'))).toString().trim().split('\n').length, files: list(arg(a, '--precision')) } }); put(o('missing-filings.json'), []); put(o('changes.csv'), 'ticker,line,kind,end,change,amount,why\nALFA,revenue,quarter,2025-12-31,emptied,1,x\n'); return done(); },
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
    'official-cash-balance.js': (a) => { put(arg(a, '--out'), { asOf: arg(a, '--as-of'), rows: JSON.parse(fs.readFileSync(path.join(arg(a, '--statements'), 'listings.json'))).map((r) => ({ ...r, balance: { cash: { value: 500 } }, cash: { operatingCashFlowTtm: { value: 50 } } })) }); return done(); },
  };
  return async (name, args) => { log.push(name + (args.includes('--step') ? ' ' + arg(args, '--step') : '')); if (stopAt && log.length === stopAt) return { code: 3, out: '', err: 'budget' }; assert.ok(does[name], 'stand-in for ' + name); return does[name](args); };
}

const D1 = '2026-12-16', D2 = '2026-12-19', NOW = (day) => Date.parse(day + 'T12:00:00Z'), after = (day) => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
const SNAPS = fresh('snapshots'); for (const f of Object.values(FIRMS)) put(path.join(SNAPS, f.t + '.json'), '{}');
const input = (dir, asOf, more = {}) => { const { source, ...rest } = more, s = source || sec({ day: after(asOf) }); return collect({ dir, work: fresh('work'), asOf, now: () => NOW(after(asOf)), watch: WATCH, get: s.get, run: scripts(), snapshots: SNAPS, prices: 'prices.json', bulkFrom: 3, minTickers: 1, minIndexRows: 1, ...rest }); };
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
  await check('an older report that the facts lack or hold in part is read although the newest one is there, and its file stays', async () => {
    for (const fault of [{ lacks: [accn(4, 1)] }, { partly: [accn(4, 1)] }]) {
      const dir = fresh('older'), file = path.join(dir, 'instances', pad(4), accn(4, 1) + '.xml.gz'); await input(dir, '2026-12-22', { source: sec({ day: '2026-12-23', ...fault }) });
      const book = path.join(dir, 'manifest.json'), read = JSON.parse(fs.readFileSync(book));
      assert.deepEqual(read.firms[pad(4)].notInFacts?.map((x) => x.accn), [accn(4, 1)], 'the store names it, also when the facts know its number');
      assert.deepEqual([fs.existsSync(file), list(path.join(dir, 'instances'))], [true, [pad(4)]], JSON.stringify(fault));
      // a folder of an earlier state: without the list of own files and without the file
      delete read.firms[pad(4)].ownFiles; delete read.steps.instances; fs.writeFileSync(book, JSON.stringify(read)); fs.rmSync(path.dirname(file), { recursive: true });
      await input(dir, '2026-12-22', { source: sec({ day: '2026-12-23', ...fault }) }); assert.ok(fs.existsSync(file), 'the list is made up for');
      const before = sha(fs.readFileSync(file)); FIRMS[4].filings.push(['8-K', '2026-12-23', '2026-12-23']);
      try { await input(dir, '2026-12-23', { source: sec({ day: '2026-12-24' }) }); } finally { FIRMS[4].filings.pop(); }
      assert.equal(sha(fs.readFileSync(file)), before, 'an original that was read is not deleted when the facts bring the report later');
      // Its note got lost: the script that writes the notes is asked again, also for a report the facts hold by now.
      const note = file.replace(/\.xml\.gz$/, '.json'); fs.rmSync(note); await input(dir, '2026-12-28', { source: sec({ day: '2026-12-29' }) }); assert.ok(fs.existsSync(note), 'the note is back');
    }
  });
  await check('a report or correction whose own file does not come holds the firm however long it waits', async () => {
    const normal = scripts(), run = async (n, a) => { if (n !== 'sec-instance-fetch.js') return normal(n, a); const failed = JSON.parse(fs.readFileSync(arg(a, '--filings'))).map((f) => 'CIK ' + Number(f.cik) + ' ' + f.accn + ' 503'); return { code: failed.length ? 1 : 0, out: JSON.stringify({ failed }) + '\n', err: '' }; };
    const dir = fresh('waits'), go = (asOf) => input(dir, asOf, { source: sec({ day: after(asOf), partly: [accn(4, 1)] }), run });
    for (const asOf of ['2026-12-19', '2026-12-22', '2026-12-29']) { const r = await go(asOf); assert.deepEqual([asOf, r.open[pad(4)]?.reasons.instances], [asOf, 'own XBRL file not read: CIK 4 ' + accn(4, 1) + ' 503']); }
  });
  await check('an own XBRL file without its note holds back its firm alone: the store names the firm and the file, the day goes on', async () => {
    const normal = scripts(), why = 'own XBRL file without its note, not read: ' + pad(4) + '/' + accn(4, 1) + '.xml.gz', run = async (n, a) => { const r = await normal(n, a); if (n !== 'sec-official-report.js') return r; const f = path.join(arg(a, '--out'), 'report.json'); put(f, { ...JSON.parse(fs.readFileSync(f)), errors: [{ cik: pad(4), error: why }] }); return { ...r, code: 1 }; };
    const r = await input(fresh('noteless'), D1, { run }); assert.deepEqual([r.complete, r.open], [true, { [pad(4)]: { since: D1, reasons: { statements: why } } }]);
  });
  await check('the build log counts the firms with a plain older report nobody has read, each day and also at none; it does not stop', async () => {
    // Known limit: a correction or a report outside the filing list takes the firm out (scripts/official-corpus.js), a plain older report that is missing does not.
    const dir = fresh('older-missing'), file = path.join(dir, 'manifest.json'); await input(dir, D1);
    const logOf = async (firms, notListed = {}) => { const m = JSON.parse(fs.readFileSync(file)), lines = []; for (const i of [1, 2, 3, 4]) { delete m.firms[pad(i)].notInFacts; delete m.firms[pad(i)].notListed; } for (const [i, forms] of Object.entries(firms)) m.firms[pad(i)].notInFacts = forms.map((form, n) => ({ form, accn: accn(i, 7 + n), filed: '2026-02-01' })); for (const [i, list] of Object.entries(notListed)) m.firms[pad(i)].notListed = list; put(file, m); await parts(dir, D1, { log: (x) => lines.push(x) }); return lines.filter((x) => /older report/.test(x)); };
    assert.deepEqual(await logOf({}), ['[official-store-build] older report not read, without a correction: 0 firms']);
    assert.deepEqual(await logOf({ 1: ['10-Q'], 2: ['10-Q', '10-K/A'], 3: ['10-Q'], 4: ['10-K'] }, { 3: [{ form: '10-Q', accn: accn(3, 9), day: '2026-02-02' }] }), ['::warning::[official-store-build] older report not read, without a correction: 2 firms, their figures stay: ' + pad(1) + ', ' + pad(4)]);
  });
  await check('the page reader names a firm whose own XBRL file lacks its note: that firm waits alone, and its line is the one the script really writes', async () => {
    const normal = scripts(), dir = fresh('noteless-pages'), work = fresh('noteless-real'); let line = null;
    // The real script on a folder of one firm, so that this test and the script cannot drift apart.
    put(path.join(work, 'inst', pad(4), accn(4, 1) + '.xml.gz'), gz('<xbrl/>')); put(path.join(work, 'firms.json'), JSON.stringify([{ ticker: 'D', cik: pad(4), status: 'ok' }])); fs.mkdirSync(path.join(work, 'print')); fs.mkdirSync(path.join(work, 'sec'));
    const real = require('node:child_process').spawnSync(process.execPath, [path.join(__dirname, '../scripts/sec-statement-fetch.js'), '--sec', path.join(work, 'sec'), '--listings', path.join(work, 'firms.json'), '--as-of', D1, '--print', path.join(work, 'print'), '--instances', path.join(work, 'inst')], { encoding: 'utf8', env: { ...process.env, SEC_CONTACT: 'test@example.com' } });
    [line] = JSON.parse(real.stdout.trim().split('\n').pop()).failed; assert.match(line, /without its note/);
    const r = await input(dir, D1, { run: async (n, a) => { const x = await normal(n, a); return n === 'sec-statement-fetch.js' && !a.includes('--breakdowns') ? { ...x, code: 1, out: JSON.stringify({ failed: [line] }) } : x; } });
    assert.equal(r.complete, true); assert.deepEqual(Object.keys(r.open), [pad(4)]); assert.equal(r.open[pad(4)].reasons.pages, 'printed page not read: ' + line);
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
  await check('an index that comes after that of the next day is read late, for ten days', async () => {
    const dir = fresh('late-index'); fs.cpSync(whole, dir, { recursive: true }); const hidden = { noIndex: ['2026-12-17'] };
    assert.equal((await input(dir, D2, { source: sec({ day: after(D2), ...hidden }) })).complete, true); assert.deepEqual(loadManifest(dir).notes.daysWithoutIndex, ['2026-12-17']); assert.equal(loadManifest(dir).firms[pad(2)].newest.accn, accn(2, 1), 'the report of that day is not known yet');
    const b = JSON.parse(fs.readFileSync(path.join(await parts(dir, D2), 'build.json'))); assert.deepEqual(b.daysWithoutIndex, ['2026-12-17']);
    const none = sec({ day: '2026-12-23', ...hidden }); await input(dir, '2026-12-22', { source: none }); assert.deepEqual(loadManifest(dir).notes.daysWithoutIndex, ['2026-12-17']);
    const cut = await input(dir, '2026-12-23', { source: sec({ day: '2026-12-24', budget: 6 }) }); assert.equal(cut.complete, false); assert.deepEqual(loadManifest(dir).notes.daysWithoutIndex, ['2026-12-17'], 'kept until its firms are read');
    assert.equal((await input(dir, '2026-12-23')).complete, true); assert.deepEqual(loadManifest(dir).notes.daysWithoutIndex, []); assert.equal(loadManifest(dir).firms[pad(2)].newest.accn, accn(2, 2));
    const old = fresh('late-index'); fs.cpSync(whole, old, { recursive: true }); await input(old, D2, { source: sec({ day: after(D2), ...hidden }) }); const s = sec({ day: '2026-12-31' }); await input(old, '2026-12-30', { source: s }); assert.ok(!s.calls.some((u) => u.includes('20261217')));
  });
  await check('an index with a head and too few rows is not believed: the run stops, or the day is named and read again', async () => {
    const dir = fresh('stub'), at17 = '2026-12-17'; fs.cpSync(whole, dir, { recursive: true });
    const r = await input(dir, at17, { source: sec({ day: '2026-12-18' }), minIndexRows: undefined }); assert.equal(r.complete, false); assert.match(r.stopped, /index of 2026-12-17 has only 3 rows/, 'the floor without a word from the caller is 100');
    assert.equal(loadManifest(dir).firms[pad(2)].through, D1); assert.equal((await input(dir, at17, { source: sec({ day: '2026-12-18', stub: [at17] }) })).complete, false);
    assert.equal((await input(dir, at17)).complete, true); assert.equal(loadManifest(dir).firms[pad(2)].newest.accn, accn(2, 2));
    const old = fresh('stub'); fs.cpSync(whole, old, { recursive: true }); assert.equal((await input(old, D2, { source: sec({ day: after(D2), stub: [at17] }) })).complete, true); assert.deepEqual(loadManifest(old).notes.daysWithoutIndex, [at17], 'a later index is there: named');
    await input(old, '2026-12-22', { source: sec({ day: '2026-12-23', stub: [at17] }) }); assert.deepEqual(loadManifest(old).notes.daysWithoutIndex, [at17]);
    await input(old, '2026-12-23'); assert.deepEqual([loadManifest(old).notes.daysWithoutIndex, loadManifest(old).firms[pad(2)].newest.accn], [[], accn(2, 2)]);
    const long = loadManifest(old); long.notes.daysWithoutIndex = ['2025-11-19', '2025-11-20']; put(path.join(old, 'manifest.json'), long);
    await input(old, '2026-12-24'); assert.deepEqual(loadManifest(old).notes.daysWithoutIndex, ['2025-11-20'], 'a day SEC never published is named for 400 days');
  });
  await check('a filing the filing list never shows: a letter holds no firm, a report or notice for thirty days, then it is named', async () => {
    const never = [accn(1, 3)], far = async (dir, asOf, unlisted) => { await input(dir, asOf, { source: sec({ day: after(asOf), unlisted }) }).catch((e) => { if (!/no cover pages/.test(e.message)) throw e; }); return loadManifest(dir); };   // the stand-in has no notes data of 2027
    for (const form of ['CORRESP', 'UPLOAD', 'DRSLTR']) { FIRMS[1].filings.push([form, '2026-12-17', '2026-12-17']); try { const dir = fresh('letter'); fs.cpSync(whole, dir, { recursive: true }); assert.deepEqual((await input(dir, D2, { source: sec({ day: after(D2), unlisted: never }) })).open, {}, form); assert.equal(loadManifest(dir).firms[pad(1)].notListed, undefined); } finally { FIRMS[1].filings.pop(); } }
    FIRMS[1].filings.push(['8-K', '2026-12-17', '2026-12-17']);
    try {
      const dir = fresh('deleted'); fs.cpSync(whole, dir, { recursive: true }); assert.match((await input(dir, D2, { source: sec({ day: after(D2), unlisted: never }) })).open[pad(1)].reasons.firms, /8-K .* not in the filing list/);
      assert.ok((await far(dir, '2027-01-15', never)).open[pad(1)]); const m = await far(dir, '2027-01-26', never), row = { form: '8-K', accn: never[0], day: '2026-12-17' };
      assert.deepEqual([m.open[pad(1)], m.firms[pad(1)].notListed], [undefined, [row]]);
      const named = fresh('deleted'); fs.cpSync(anew, named, { recursive: true }); const n = loadManifest(named); n.firms[pad(2)].notListed = [row]; put(path.join(named, 'manifest.json'), n);
      const p = packed(await parts(named, D2), named); assert.deepEqual(p.reasons, []); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(unpack(p.out, p.pointer), 'store.json'))).notListed, { [pad(2)]: [row] });
    } finally { FIRMS[1].filings.pop(); }
  });
  await check('a correction the facts lack holds the firm for three days, then its own file is read; without that file the store names it; one that arrives later comes in', async () => {
    const accnOf = accn(1, 3); FIRMS[1].filings.push(['10-K/A', '2026-12-17', '2025-12-31']);
    try {
      const dir = fresh('correction'), lacks = [accnOf], go = async (asOf, more = {}) => input(dir, asOf, { source: sec({ day: after(asOf), ...more }) }); fs.cpSync(whole, dir, { recursive: true });
      const r = await go(D2, { lacks }); assert.deepEqual(r.open, { [pad(1)]: { since: D2, reasons: { firms: '10-K/A ' + accnOf + ' not in the facts' } } });
      assert.ok(!JSON.parse(fs.readFileSync(path.join(await parts(dir, D2), 'admission/listings.json'))).some((l) => l.ticker === 'ALFA'), 'no figure while it waits');
      assert.deepEqual((await go('2026-12-22', { lacks })).open, {}); const named = { [pad(1)]: [{ form: '10-K/A', accn: accnOf, filed: '2026-12-17' }] };
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(await parts(dir, '2026-12-22'), 'build.json'))).notInFacts, {}, 'the switch takes out firms with a named correction; this one was read from its own file');
      fs.rmSync(path.join(dir, 'instances', pad(1), accnOf + '.json'));   // the reader goes by the note
      const p = await parts(dir, '2026-12-22'); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(p, 'build.json'))).notInFacts, named);
      const list_ = JSON.parse(fs.readFileSync(path.join(p, 'admission/listings.json'))), eps_ = JSON.parse(fs.readFileSync(path.join(p, 'eps.json'))); list_.find((l) => l.ticker === 'ALFA').admitted = true; eps_.firms.ALFA = { value: 1, price: 10 }; put(path.join(p, 'admission/listings.json'), list_); put(path.join(p, 'eps.json'), eps_);
      const k = packed(p, dir); assert.deepEqual(k.reasons, []); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(unpack(k.out, k.pointer), 'store.json'))).notInFacts, named);
      const s = sec({ day: '2026-12-24' }); await input(dir, '2026-12-23', { source: s }); assert.ok(s.calls.some((u) => u.includes('companyfacts/CIK' + pad(1)))); assert.equal(loadManifest(dir).firms[pad(1)].notInFacts, undefined);
      const first = fresh('correction'); assert.deepEqual(Object.keys((await input(first, D2, { source: sec({ day: after(D2), lacks }) })).open), [pad(1)], 'also in a first reading');
      const gone = fresh('correction'); fs.cpSync(whole, gone, { recursive: true }); await input(gone, '2026-12-22', { source: sec({ day: '2026-12-23', lacks }) }); const late = sec({ day: '2027-01-27', lacks }); await input(gone, '2027-01-26', { source: late }).catch((e) => { if (!/no cover pages/.test(e.message)) throw e; }); assert.ok(!late.calls.some((u) => u.includes('companyfacts/CIK' + pad(1))), 'not asked for ever');
    } finally { FIRMS[1].filings.pop(); }
  });
  await check('an answer that is cut, has a strange status or is no index replaces nothing', async () => {
    const bent = (match, how) => { const s = sec({ day: after(D2) }); return { source: { get: async (url, o) => { const r = await s.get(url, o); return match.test(url) ? how(r) : r; } } }; }, half = (r) => ({ ...r, body: r.body.subarray(0, r.body.length - 20) });
    for (const [match, how, what] of [[/companyfacts\/CIK/, half, SyntaxError], [/submissions\/CIK/, half, SyntaxError], [/companyfacts\/CIK/, (r) => ({ ...r, status: 206 }), /status 206/], [/\.idx$/, (r) => ({ ...r, body: Buffer.from('<html>') }), /not readable/]]) {
      const dir = fresh('bent'); fs.cpSync(whole, dir, { recursive: true }); const was = tree(path.join(dir, 'sec'));
      await assert.rejects(input(dir, D2, bent(match, how)), what); const now = tree(path.join(dir, 'sec')); for (const [n, h] of Object.entries(now)) if (n.startsWith('facts')) assert.equal(h, was[n], n);
      assert.notDeepEqual(unfinished(loadManifest(dir), D2), []); assert.equal((await input(dir, D2)).complete, true); assert.deepEqual(files(dir), files(anew));
    }
  });
  await check('a filing that a data set holds by now is no longer read from its pages', async () => {
    const dir = fresh('sets'), normal = scripts(), seen = []; fs.cpSync(whole, dir, { recursive: true }); fs.rmSync(path.join(dir, 'print/2026q3.done'));
    await input(dir, D2, { run: async (n, a) => { if (n === 'sec-statement-fetch.js' && !a.includes('--breakdowns')) seen.push([1, 2].map((i) => fs.existsSync(path.join(dir, 'sec/face', pad(1), accn(1, i))))); const r = await normal(n, a); if (n === 'sec-statement-sets.js') put(path.join(arg(a, '--out'), pad(1), '2026q3.json.gz'), gz({ [accn(1, 1)]: {} })); return r; } });
    assert.deepEqual(seen, [[false, true]]);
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
    // Four lanes refused at once are one refusal, and an answer to an older request does not end the pause.
    startBudget(file, { minutes: 60, requests: 99, now: t }); const four = limiter(file, clock), starts = []; for (let i = 0; i < 4; i++) starts.push(await four.slot()); t += 10; for (const s of starts.slice(0, 3)) four.answered(429, null, s);
    assert.equal(four.state().refusals, 1); const until = four.state().blockedUntil; four.answered(200, null, starts[3]); assert.deepEqual([four.state().refusals, four.state().blockedUntil], [1, until]); four.answered(200, null, await four.slot()); assert.equal(four.state().refusals, 0);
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
    const slow = (code) => { startBudget(file, { minutes: 60, requests: 9 }); fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file)), blockedUntil: Date.now() + 2500 })); return spawnSync(process.execPath, ['-r', stub, '-r', path.join(__dirname, '../lib/official-store-net.js'), '-e', code], { env: { ...process.env, OFFICIAL_STORE_NET: file }, encoding: 'utf8' }).stdout; };
    put(stub, "globalThis.fetch = async (u, o = {}) => { console.log(o.signal?.aborted ? 'over' : 'sent'); return new Response('x'); };"); assert.equal(slow("fetch('https://www.sec.gov/x', { signal: AbortSignal.timeout(300) })"), 'sent\n', 'the time limit starts when the request does');
    put(stub, "globalThis.fetch = async (u, o = {}) => { console.log(String(u) + ' ' + (o.redirect || 'follow')); return new Response('x'); };");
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
    await assert.rejects(as('sec-official-report.js', (a) => (arg(a, '--precision') === path.join(anew, 'precision') ? 7 : 8)), /ended with 7/, 'the statements know how exactly the filings state their amounts');
    await assert.rejects(as('sic-sector-report.js', () => 1), /part sector: sic-sector-report.js ended with 1/);
    await assert.rejects(as('sic-sector-report.js', () => null), /part sector/, 'a killed script is no finished one');
    await assert.rejects(as('official-size-report.js', (a) => { put(path.join(arg(a, '--out'), 'report.json'), { asOf: D1 }); return 0; }), /part size is of 2026-12-16/);
    await assert.rejects(parts(anew, D2, { scriptExists: () => false }), /part cash: scripts\/official-cash-balance.js is not in this checkout/); await assert.rejects(parts(anew, D2, { view: path.join(TMP, 'none.json') }), /part cash: the official-view.json given with --view is not there/);
    const without = await parts(anew, D2, { view: undefined }); assert.ok(without, 'the build does not need the official list'); assert.ok(!steps({ inputs: anew, out: 'o', asOf: D2, snapshots: 's', prices: 'p', history: 'h', calendar: 'c' }).find(([p]) => p === 'cash')[2].includes('--view'));
    const stopped = fresh('no-cash'); await assert.rejects(parts(anew, D2, { out: stopped, scriptExists: () => false }), /part cash/); assert.ok(Array.isArray(JSON.parse(fs.readFileSync(path.join(stopped, 'build.json'))).lapsedReadings), 'the lapsed readings are named all the same');
    await assert.rejects(parts(anew, D2, { sameFx: () => false }), /official-fx.json is not the table/);
    await assert.rejects(parts(anew, D2, { out: good }), /the output folder is not empty/);
    const bent = fresh('bent'); fs.cpSync(anew, bent, { recursive: true }); put(path.join(bent, 'sec/facts/0000000001.json.gz'), gz('{}'));
    await assert.rejects(parts(bent, D2), /differ from its manifest: 1, first facts\/0000000001/);
    const less = fresh('snapshots'); fs.cpSync(SNAPS, less, { recursive: true }); fs.rmSync(path.join(less, 'ZETA.json'));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(await parts(anew, D2, { snapshots: less }), 'build.json'))).withoutSnapshot, ['ZETA']);
    const order = steps({ inputs: anew, out: 'o', asOf: D2, snapshots: 's', prices: 'p', history: 'h', calendar: 'c', view: 'v' });
    for (const [, script] of order) assert.ok(fs.existsSync(path.join(__dirname, '../scripts', script)), script);
  });

  await check('the rules on share counts and the join with an old registrant get what they need, in the reading as in the build', async () => {
    const seen = [], normal = scripts(), dir = fresh('evidence'); await input(dir, D1, { run: async (n, a) => { if (n === 'sec-official-shares-report.js') seen.push(a); return normal(n, a); } });
    const evidence = ['--print', path.join(dir, 'print'), '--faces', path.join(dir, 'sec', 'face'), '--facts', path.join(dir, 'sec', 'facts')], within = (a) => a.slice(a.indexOf('--print'), a.indexOf('--print') + 6);
    const argsOf = (part) => steps({ inputs: dir, out: 'o', asOf: D1, snapshots: 's', prices: 'p', history: 'h', calendar: 'c', view: 'v' }).find(([p]) => p === part)[2];
    assert.ok(seen.length > 0); for (const a of [...seen, argsOf('shares')]) assert.deepEqual(within(a), evidence);
    const names = (script) => [...fs.readFileSync(path.join(__dirname, '../scripts', script), 'utf8').matchAll(/'(--[a-z-]+)'/g)].map((x) => x[1]);
    for (const [part, script, args] of steps({ inputs: dir, out: 'o', asOf: D1, snapshots: 's', prices: 'p', history: 'h', calendar: 'c', view: 'v' })) if (['statements', 'shares', 'size', 'eps', 'cash'].includes(part)) for (const x of args.filter((y) => y.startsWith('--'))) assert.ok(names(script).includes(x), script + ' knows ' + x);
    assert.equal(arg(argsOf('size'), '--facts'), path.join(dir, 'sec', 'facts'), 'without it the count check never runs'); assert.ok(!argsOf('size').includes('--class-rights'), 'an open question of method');
    assert.ok(!argsOf('statements').includes('--predecessors')); put(path.join(dir, 'predecessors', 'ciks.json'), '{}'); assert.equal(arg(argsOf('statements'), '--predecessors'), path.join(dir, 'predecessors'));
  });
  await check('the build does not read the published list of official figures: no published day carries one yet, and the newest one may be of the next pull', () => {
    const text = fs.readFileSync(path.join(__dirname, '../.github/workflows/official-store.yml'), 'utf8');
    assert.ok(text.includes('scripts/official-store-build.js --inputs')); assert.ok(!text.includes('official-view.json') && !text.includes('--view') && !/git (?:fetch|show)|FETCH_HEAD/.test(text));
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
    refused('price-differs', { change: (edit) => edit('size/listings.json', (x) => { const l = x.find((y) => y.ticker === 'DELTA'); l.price.day = null; l.evidence.marketCap = { value: null, priceDay: null }; }) });
    refused('price-differs', { change: (edit) => edit('size/listings.json', (x) => { x.find((l) => l.ticker === 'DELTA').price.day = '2026-12-20'; }) });
    refused('eps-of-other-firms', { change: (edit) => edit('eps.json', (x) => { x.firms.ALFA = { value: 1, price: 10 }; }) });
    refused('part-not-complete', { change: (edit) => edit('cash.json', (x) => { x.rows.find((r) => r.ticker === 'DELTA').cik = '0000000001'; }) }); refused('part-not-complete', { change: (edit) => edit('cash.json', (x) => { x.rows = []; }) }); refused('part-not-complete', { change: (edit) => edit('dates/listings.json', () => []) });
    refused('part-not-complete', { change: (edit) => edit('statements/report.json', (x) => { x.errors = [{}]; }) }); refused('part-not-complete', { change: (_e, p) => put(path.join(p, 'statements/statements.ndjson.gz'), 'no gzip') });
    const lines = (how) => ({ change: (_e, p) => { const f = path.join(p, 'statements/statements.ndjson.gz'); put(f, gz(how(zlib.gunzipSync(fs.readFileSync(f)).toString().trim().split('\n')).join('\n') + '\n')); } });
    assert.match(refused('part-not-complete', lines((x) => x.slice(0, 2))).join(), /rounding looked at 6 firms, the statements hold 2.*3 admitted listings without statements/); refused('part-not-complete', lines(() => [])); refused('part-of-another-day', lines((x) => x.map((l) => l.replace('"asOf":"' + D2, '"asOf":"' + D1))));
    assert.match(refused('part-not-complete', lines((x) => x.map((l) => (l.includes('"cik":"0000000002"') ? l.replace('"status":"ok"', '"status":"withdrawn-by-issuer"') : l)))).join(), /1 admitted listings without statements or dates, first DELTA/);
    const other = fresh('inputs'); fs.cpSync(anew, other, { recursive: true }); put(path.join(other, 'official-fx.json'), '{"rates":{"EUR":2}}'); refused('inputs-changed-since-the-build', { inputs: other });
    put(path.join(other, 'official-fx.json'), fs.readFileSync(path.join(anew, 'official-fx.json'))); put(path.join(other, 'ciks.json'), { ...JSON.parse(fs.readFileSync(path.join(anew, 'ciks.json'))), fetchedAt: D1 + 'T23:59:59.000Z' }); refused('part-of-another-day', { inputs: other });
    assert.match(refused('too-few-firms', { more: { min: undefined } }).join(), /at least 1000/);
    refused('eps-of-other-firms', { change: (edit) => edit('eps.json', (x) => { delete x.firms.DELTA; }) });
    refused('too-many-open-firms', { inputs: open, more: { maxOpen: 0.1 } }); refused('too-few-firms', { more: { min: 5 } }); refused('no-store-before', { more: { first: undefined } }); refused('commit-missing', { more: { commit: 'main' } }); refused('day-not-over', { more: { now: NOW(D2) } });
    const old = (change) => { const d = fresh('before'); fs.cpSync(before, d, { recursive: true }); const s = JSON.parse(fs.readFileSync(path.join(d, 'store.json'))); s.asOf = D1; change(s, d); put(path.join(d, 'store.json'), s); return { more: { first: undefined, before: d } }; };
    refused('older-than-the-store-before', old((s) => { s.asOf = D2; })); refused('far-fewer-firms-than-before', old((s) => { s.admitted = 5; }));
    const later = (how) => old((s, d) => { s.admitted = 3; const f = path.join(d, 'statements/statements.ndjson.gz'); put(f, gz(how(zlib.gunzipSync(fs.readFileSync(f)).toString()))); }).more;
    assert.match(refused('newest-period-went-back', { more: later((x) => x.replace(/"end":"2026-(11-30|09-30)"/g, '"end":"2026-12-05"')) }).join(), /4 firms, first 0000000002 2026-12-05 -> 2026-11-30/);
    // One firm alone goes out with its reason, and stays out until the period is reached again.
    const back = packed(good, anew, later((x) => x.replace('"end":"2026-11-30"', '"end":"2026-12-05"'))); assert.deepEqual(back.reasons, []);
    const without = unpack(back.out, back.pointer), at = (d, n) => JSON.parse(fs.readFileSync(path.join(d, n))), gone = { '0000000002': { since: D2, was: '2026-12-05', now: '2026-11-30' } }, admittedIn = (d) => at(d, 'admission/listings.json').filter((l) => l.admitted).map((l) => l.ticker);
    assert.deepEqual([at(without, 'store.json').wentBack, at(without, 'store.json').admitted, admittedIn(without), Object.keys(at(without, 'eps.json').firms)], [gone, 3, ['HIKE', 'LATE', 'ZETA'], ['HIKE', 'LATE', 'ZETA']]); assert.deepEqual(at(without, 'admission/listings.json').find((l) => l.ticker === 'DELTA').failedPoints, [{ point: 'store', reasons: ['newest-period-went-back:2026-12-05:2026-11-30'] }]);
    put(path.join(without, 'store.json'), { ...at(without, 'store.json'), asOf: D1 }); const next = packed(good, anew, { first: undefined, before: without }); assert.deepEqual(next.reasons, []); assert.deepEqual(at(unpack(next.out, next.pointer), 'store.json').wentBack, gone, 'the store before holds the older period by now; the firm stays out');
    put(path.join(without, 'store.json'), { ...at(without, 'store.json'), wentBack: { '0000000002': { since: D1, was: '2026-11-30', now: '2026-09-30' } } }); const again = packed(good, anew, { first: undefined, before: without }); assert.deepEqual([at(unpack(again.out, again.pointer), 'store.json').wentBack, admittedIn(unpack(again.out, again.pointer)).length], [{}, 4]);
    // A firm that was out for a day: the store before has no figures of it, only its last period.
    const away = packed(good, anew, old((s, d) => { s.admitted = 3; s.lastPeriods = { '0000000002': '2026-12-05', '0000000009': '2026-09-30' }; const f = path.join(d, 'statements/statements.ndjson.gz'); put(f, gz(zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n').filter((l) => !l.includes('"cik":"0000000002"')).join('\n'))); }).more); assert.deepEqual(away.reasons, []);
    const awayStore = at(unpack(away.out, away.pointer), 'store.json'); assert.deepEqual([awayStore.wentBack, awayStore.lastPeriods], [gone, { '0000000009': '2026-09-30' }]);
    // A period end that is later than the store it stood in, or of a firm that store did not admit, was a slip and holds nobody.
    const slip = later((x) => x.replace('"end":"2026-11-30"', '"end":"2062-11-30"')); assert.deepEqual(at(unpack(...((r) => [r.out, r.pointer])(packed(good, anew, slip))), 'store.json').wentBack, {});
    const unseen = old((s, d) => { s.admitted = 3; s.lastPeriods = { '0000000003': '2062-09-30' }; put(path.join(d, 'admission/listings.json'), at(d, 'admission/listings.json').map((l) => (l.ticker === 'DELTA' ? { ...l, admitted: false } : l))); const f = path.join(d, 'statements/statements.ndjson.gz'); put(f, gz(zlib.gunzipSync(fs.readFileSync(f)).toString().replace('"end":"2026-11-30"', '"end":"2026-12-05"'))); }).more;
    const seen = packed(good, anew, unseen); assert.deepEqual(seen.reasons, []); assert.deepEqual([at(unpack(seen.out, seen.pointer), 'store.json').wentBack, at(unpack(seen.out, seen.pointer), 'store.json').admitted], [{}, 4]);
    // Three at once: refused with the way out; with exactly their names they go out, and the memory of the others stays.
    const three = { ...later((x) => x.replaceAll('"end":"2026-09-30"', '"end":"2026-12-05"').replace('"end":"2026-11-30"', '"end":"2026-12-05"')) }; put(path.join(three.before, 'store.json'), { ...at(three.before, 'store.json'), admitted: 1, lastPeriods: { '0000000009': '2026-09-30' } });
    assert.match(refused('newest-period-went-back', { more: three }).join(), /start by hand with went_back \(--went-back\) DELTA,HIKE,ZETA: exactly these/);
    refused('newest-period-went-back', { more: { ...three, wentBack: ['DELTA', 'HIKE'] } }); refused('newest-period-went-back', { more: { ...three, wentBack: ['DELTA', 'HIKE', 'LATE', 'ZETA'] } }); refused('newest-period-went-back', { more: { ...old(() => {}).more, wentBack: ['DELTA'] } }); refused('newest-period-went-back', { more: { wentBack: ['DELTA'] } });
    const let_ = packed(good, anew, { ...three, wentBack: ['ZETA', 'DELTA', 'HIKE'] }); assert.deepEqual(let_.reasons, []); const after_ = unpack(let_.out, let_.pointer); assert.deepEqual([admittedIn(after_), Object.keys(at(after_, 'store.json').wentBack), at(after_, 'store.json').lastPeriods], [['LATE'], ['0000000002', '0000000003', '0000000006'], { '0000000009': '2026-09-30' }]);
    // What the parts have to hold by themselves.
    refused('price-not-in-dollars', { change: (edit) => edit('size/listings.json', (x) => { x.find((l) => l.ticker === 'DELTA').price.currency = 'EUR'; }) }); refused('price-not-in-dollars', { change: (edit) => edit('size/listings.json', (x) => { x.find((l) => l.ticker === 'DELTA').price.currency = null; }) });
    assert.match(refused('part-not-complete', { change: (_e, p) => put(path.join(p, 'rounding/changes.csv'), 'ticker,line,kind,end,change,amount,why\n') }).join(), /changes.csv has no row/);
    assert.match(refused('part-not-complete', { change: (edit) => edit('cash.json', (x) => { for (const r of x.rows) r.balance.cash = { value: null, reason: 'x' }; }) }).join(), /has cash for 0 of 4/); assert.match(refused('part-not-complete', { change: (edit) => edit('cash.json', (x) => { for (const r of x.rows) r.cash = {}; }) }).join(), /has operatingCashFlowTtm for 0 of 4/);
    assert.deepEqual([at(before, 'store.json').scaleCompared, awayStore.scaleCompared], [false, true]);
    // Scale and number of the figures against the store before.
    const scaled = (n, how) => old((_s, d) => put(path.join(d, n), how(at(d, n))));
    refused('figures-on-another-scale', scaled('size/listings.json', (x) => x.map((l) => ({ ...l, evidence: { marketCap: { ...l.evidence.marketCap, value: 1e6 } } })))); refused('figures-on-another-scale', scaled('eps.json', (x) => { for (const f of Object.values(x.firms)) f.value = 0.01; return x; }));
    const inStatements = (from, to) => old((_s, d) => { const f = path.join(d, 'statements/statements.ndjson.gz'); put(f, gz(zlib.gunzipSync(fs.readFileSync(f)).toString().replaceAll(from, to))); });
    assert.match(refused('figures-on-another-scale', inStatements('"value":1000}', '"value":1}')).join(), /revenue in the middle 1.00e\+3 times/);
    assert.match(refused('figures-on-another-scale', scaled('cash.json', (x) => { for (const r of x.rows) r.balance.cash.value = 5e5; return x; })).join(), /: cash in the middle 0.00100 times/); assert.match(refused('figures-on-another-scale', scaled('cash.json', (x) => { for (const r of x.rows) r.cash.operatingCashFlowTtm.value = 5; return x; })).join(), /operatingCashFlowTtm in the middle 10.0 times/);
    refused('far-fewer-figures-than-before', { change: (edit) => edit('eps.json', (x) => { for (const f of Object.values(x.firms)) f.value = null; }), ...old(() => {}) });
    const jump = packed(good, anew, scaled('size/listings.json', (x) => { x.find((l) => l.ticker === 'DELTA').evidence.marketCap.value = 1e7; return x; }).more); assert.deepEqual(jump.reasons, []); assert.deepEqual(at(unpack(jump.out, jump.pointer), 'store.json').valueJumps, [{ ticker: 'DELTA', factor: 100 }]);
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
    put(path.join(p, 'size/listings.json'), F.size.map((l) => ({ ...l, price: { value: price(l.ticker), currency: 'USD', day: l.evidence.marketCap.priceDay || '2026-12-18' } }))); put(path.join(p, 'rounding/changes.csv'), 'ticker,line,kind,end,change,amount,why\n0000000002,revenue,quarter,2025-12-31,emptied,1,x\n'); put(path.join(p, 'rounding/report.json'), { input: { asOf, firms: F.statements.length } });
    put(path.join(p, 'eps.json'), { asOf, firms: Object.fromEntries(admitted.map((l) => [l.ticker, { value: null, reason: 'no-newest-report', commonHolders: null, averageShares: null, coverClasses: { reason: 'no-newest-report' }, price: price(l.ticker) }])) }); put(path.join(p, 'cash.json'), { asOf, rows: [] });
    const late = admitted.find((l) => l.cik !== admitted[0].cik).cik; // its correction is not read: the switch gives it no figures
    put(path.join(p, 'build.json'), { asOf, listings: 32, open: {}, withoutSnapshot: [], lapsedReadings: [], notInFacts: { [late]: [{ form: '10-K/A', accn: late + '-26-000009', filed: '2026-12-15' }] }, notListed: {}, daysWithoutIndex: [], fxSha256: sha(fs.readFileSync(path.join(inputs, 'official-fx.json'))) });
    // One firm had a later period in the store before: it goes out alone, and the real readers take the package without it.
    const plain = packed(p, inputs, { min: 20, minCash: 0 }); assert.deepEqual(plain.reasons, []);
    const past = unpack(plain.out, plain.pointer), f = path.join(past, 'statements/statements.ndjson.gz'), one = admitted[0], s_ = JSON.parse(fs.readFileSync(path.join(past, 'store.json')));
    put(path.join(past, 'store.json'), { ...s_, asOf: D1 }); put(f, gz(zlib.gunzipSync(fs.readFileSync(f)).toString().trim().split('\n').map((x) => { const s = JSON.parse(x); return s.cik === one.cik ? JSON.stringify({ ...s, newest: { ...s.newest, end: '2026-12-01' } }) : x; }).join('\n') + '\n')); admitted.splice(0, admitted.length, ...admitted.filter((l) => l.cik !== one.cik));
    const r = packed(p, inputs, { min: 20, minCash: 0, first: undefined, before: past }); assert.deepEqual(r.reasons, []);
    // The switch itself opens the package, with the lines of daily-pull.yml: pointer, name, checksum, day.
    const opened = openStore(r.out, TMP); assert.deepEqual([opened.status, opened.asOf], [0, asOf], opened.said);
    const { store } = opened, at = (n) => path.join(store, n); assert.deepEqual(require('../scripts/official-new-reports.js').lateDays(at('store.json'), asOf), [], 'the days without an index are read out of the package'); assert.equal(JSON.parse(fs.readFileSync(at('store.json'))).admitted, admitted.length);
    const { records } = await assemble({ asOf, snapshots: raw, statements: at('statements'), dates: at('dates'), size: at('size'), admission: at('admission'), rounding: at('rounding'), ciks: at('ciks.json'), fx: at('official-fx.json') });
    put(at('records.ndjson.gz'), gz(records.map((x) => JSON.stringify(x)).join('\n')));
    const manifest = await writeCorpus({ records: at('records.ndjson.gz'), store: at('store.json'), raw, out: path.join(TMP, 'corpus'), eps: at('eps.json'), cash: at('cash.json'), day: asOf, asOf, min: 20 });
    const without = admitted.filter((l) => l.cik === late).map((l) => l.ticker); assert.ok(without.length);
    const inPack = JSON.parse(fs.readFileSync(at('store.json'))), unlisted = fresh('unlisted'); put(path.join(unlisted, 'store.json'), { ...inPack, notInFacts: {}, notListed: { [late]: [{ form: '10-Q', accn: '0000000001-26-000002', day: '2026-11-02' }] } });
    const other = await writeCorpus({ records: at('records.ndjson.gz'), store: path.join(unlisted, 'store.json'), raw, out: path.join(TMP, 'corpus-unlisted'), eps: at('eps.json'), cash: at('cash.json'), day: asOf, asOf, min: 20 });
    assert.deepEqual(other.reportMissing.map((x) => [x.ticker, x.form]), without.map((t) => [t, '10-Q']), 'a report the filing list never showed');
    assert.equal(manifest.n_eingang_snapshots, admitted.length - without.length); assert.deepEqual(manifest.reportMissing.map((x) => x.ticker).sort(), [...without].sort());
  });

  await check('readings: the step for the gate names the firms outside the list and gives the rest unchanged', () => {
    const { mergeForGate } = require('../lib/annual-report-readings.js'), { FILES } = require('../scripts/annual-report-readings-input.js'), all = mergeForGate(FILES.map((n) => [n, JSON.parse(fs.readFileSync(path.join(__dirname, '../configs', n)))])).readings, two = Object.keys(all).slice(0, 2), d = path.join(fresh('readings'), 'd.json'), out = path.join(fresh('readings'), 'r.json');
    put(d, [...two, '0000000007'].map((cik) => ({ ticker: cik, cik })));
    const r = spawnSync(process.execPath, [path.join(__dirname, '../scripts/annual-report-readings-input.js'), '--dates', d, '--out', out], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(out)), Object.fromEntries(two.map((c) => [c, all[c]]))); assert.equal(JSON.parse(r.stdout).ofOtherFirms.length, Object.keys(all).length - 2);
  });

  // The three days as they stood on 2026-12-30: 29.12. green, 30.12. red because of a watcher, 28.12. without a publication. 22.12. had four pulls; the first stopped in its first job.
  const REPO = 'Karlryl/screener-data', W = REPO + '/.github/workflows/daily-pull.yml', real = () => ({
    pub: [['d1bec908b8', '2026-12-30T10:57:49.210Z', 16026, 52719690497, 'schedule', '99004b81', '2026-12-30T11:01:24.205Z'], ['acf8f952a9', '2026-12-29T11:08:30.235Z', 16089, 52491796363, 'schedule', 'e7e3b871', '2026-12-29T11:11:28.207Z'],
      ['6089a9d91e', '2026-12-26T10:07:12.109Z', 16098, 51922840830, 'schedule', '113a30fc', '2026-12-26T10:09:37.439Z']].map(([sha, generated_at, generatedFromSnapshots, run_id, event, head, written_at]) => ({ sha, index: { generated_at, generatedFromSnapshots }, stamp: { site: 'scoring-deploy', workflow: W, run_id: String(run_id), sha: head, event, written_at } })),
    runs: Object.fromEntries([[52719690497, 'failure', '99004b81'], [52491796363, 'success', 'e7e3b871'], [51922840830, 'success', '113a30fc']].map(([id, conclusion, head_sha]) => [id, { path: '.github/workflows/daily-pull.yml', head_branch: 'main', head_repository: { full_name: REPO }, event: 'schedule', status: 'completed', conclusion, head_sha }])),
    artifacts: { 52719690497: [{ id: 18233490714, name: 'snapshots', expired: false, created_at: '2026-12-30T10:35:09Z' }], 52491796363: [{ id: 18136363335, name: 'snapshots', expired: false, created_at: '2026-12-29T10:46:53Z' }] },
    main: { 'board-history/2026-12-30': '2026-12-30T11:02:10Z', 'prices/2026-12-30.json': '2026-12-30T10:34:04Z', 'board-history/2026-12-29': '2026-12-29T11:12:10Z', 'prices/2026-12-29.json': '2026-12-29T10:45:53Z' } });
  const ask = (day, change = () => {}) => { const g = real(); change(g); return publishedDay({ day, repo: REPO, api: (p) => {
    const at_ = (sha) => g.pub.find((x) => x.sha === sha), q = (k) => new URLSearchParams(p.split('?')[1]).get(k);
    if (p.startsWith('commits?sha=gh-pages')) { assert.equal(q('path'), 'outputs/publish-stamps/scoring-deploy.json'); return g.pub.filter((x) => x.stamp.written_at >= q('since')).map(({ sha }) => ({ sha })); }
    if (p.startsWith('commits?sha=main')) return g.main[q('path')] ? [{ commit: { committer: { date: g.main[q('path')] } } }] : [];
    if (p.startsWith('contents/')) return p.includes('index.json') ? at_(q('ref')).index : at_(q('ref')).stamp;
    const [, id, list] = /^actions\/runs\/(\d+)(\/artifacts)?/.exec(p); return list ? { artifacts: g.artifacts[id] || [] } : g.runs[id] || null; } }); };
  await check('the data day: a pull counts when it published that day, whatever its colour; every gap in the proof is refused', () => {
    assert.deepEqual(ask('2026-12-29'), { published: 'acf8f952a9', run: '52491796363', artifact: '18136363335', least: 16089 });
    assert.deepEqual(ask('2026-12-30'), { published: 'd1bec908b8', run: '52719690497', artifact: '18233490714', least: 16026 }, 'red and published');
    assert.throws(() => ask('2026-12-28'), /2026-12-28: not published/, 'the day before is not taken instead');
    // nur_rechnen, or a stop before the deploy: the run and its snapshots are there, a commit on gh-pages is not.
    assert.throws(() => ask('2026-12-30', (g) => { g.pub.shift(); }), /2026-12-30: not published/);
    const day = '2026-12-30', run = (more) => (g) => Object.assign(g.runs[52719690497], more), no = (change, why) => assert.throws(() => ask(day, change), why);
    no(run({ status: 'in_progress', conclusion: null }), /is not over \(in_progress\)/); no(run({ conclusion: 'cancelled' }), /ended as cancelled/); no(run({ conclusion: null }), /ended as null/);
    for (const other of [{ head_branch: 'x' }, { event: 'pull_request' }, { path: '.github/workflows/x.yml' }, { head_repository: { full_name: 'fork/screener-data' } }, { head_sha: 'other' }]) no(run(other), /no daily pull of ours on main/);
    no((g) => { delete g.runs[52719690497]; }, /does not exist any more/); no((g) => { g.pub[0].stamp.workflow = REPO + '/x.yml'; }, /names no run of the daily pull/); no((g) => { delete g.pub[0].index.generatedFromSnapshots; }, /from how many snapshots/);
    no((g) => { g.artifacts = {}; }, /no snapshots artifact/); no((g) => { g.artifacts[52719690497][0].expired = true; }, /has expired/); no((g) => { g.artifacts[52719690497][0].created_at = '2026-12-30T12:00:00Z'; }, /from before its publication/);
    no((g) => { delete g.main['board-history/' + day]; }, /is not on main/); no((g) => { g.main['board-history/' + day] = '2026-12-30T09:00:00Z'; }, /vintage was not committed/); no((g) => { g.main['prices/' + day + '.json'] = '2026-12-30T15:00:00Z'; }, /changed after the publication/);
    // Two publications of one day: the newest one, with its own snapshots.
    assert.equal(ask(day, (g) => { g.pub.unshift({ ...g.pub[0], sha: 'later' }); }).published, 'later');
    assert.equal(ask(day, (g) => { g.artifacts[52719690497].push({ id: 7, name: 'snapshots', expired: false, created_at: '2026-12-30T12:00:00Z' }); }).artifact, '18233490714', 'the upload of a second attempt is not what was published');
    assert.throws(() => publishedDay({ day, repo: REPO, api: () => { throw new Error('HTTP 502'); } }), /502/, 'no answer is no proof');
  });
  // The steps as they stand there, started as GitHub starts them (bash -e). Their programs are functions; nothing is read from the net.
  const stepText = (name) => { const s = fs.readFileSync(path.join(__dirname, '../.github/workflows/official-store.yml'), 'utf8').replace(/\r\n/g, '\n').split(/\n(?= {6}- )/).find((x) => x.startsWith('      - name: ' + name + '\n')); return s.slice(s.indexOf('        run: |\n') + 15).split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n'); };
  const bash = (name, stubs, env, cwd) => { const dir = fresh('step'), sl = (p) => p.replace(/\\/g, '/'), out = path.join(dir, 'output'); fs.writeFileSync(out, ''); fs.writeFileSync(path.join(dir, 'step.sh'), stubs + '\n' + stepText(name));
    const r = spawnSync(process.env.BASH || 'bash', ['--noprofile', '--norc', '-e', sl(path.join(dir, 'step.sh'))], { cwd: cwd || dir, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: sl(dir), GITHUB_OUTPUT: sl(out), GITHUB_REPOSITORY: REPO, ...env } });
    return { status: r.status, said: r.stdout + r.stderr, output: fs.readFileSync(out, 'utf8') }; };
  await check('the reading step under bash -e: exit 3 (time used up) and a red reading still say that there is something to save', () => {
    const read = (code) => bash('Read what is new', 'node() { return ' + code + '; }', { AS_OF: D1, MINUTES: '240' });
    const [full, later, red] = [0, 3, 1].map(read);
    assert.deepEqual([full.status, full.output], [0, 'complete=yes\n'], full.said); assert.deepEqual([later.status, later.output], [0, 'complete=no\n'], later.said); assert.match(later.said, /::warning::the input folder is not complete yet/);
    assert.deepEqual([red.status, red.output], [1, 'complete=no\n'], red.said);
    // With that output, whatever it says, the folder is saved, also after a red step.
    const save = fs.readFileSync(path.join(__dirname, '../.github/workflows/official-store.yml'), 'utf8').replace(/\r\n/g, '\n').split(/\n(?= {6}- )/).find((s) => s.startsWith('      - name: Save the input folder\n'));
    assert.match(save, /\n {8}if: always\(\) && steps\.inputs\.outputs\.complete != ''\n {8}uses: actions\/cache\/save@/);
    const bad = bash('Read what is new', 'node() { return 0; }', { AS_OF: D1, MINUTES: 'x' }); assert.deepEqual([bad.status, bad.output], [1, '']);
    // A bare "code=$?" is never reached after a failure under -e, in no step of this file.
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../.github/workflows/official-store.yml'), 'utf8'), /^\s*\w+=\$\?/m);
  });
  await check('the step of the data day under bash -e: outputs only with the whole proof and enough snapshots', () => {
    const cwd = fresh('checkout'), sha = 'b'.repeat(40); fs.mkdirSync(path.join(cwd, 'board-history', D1), { recursive: true }); fs.mkdirSync(path.join(cwd, 'prices')); fs.writeFileSync(path.join(cwd, 'prices', D1 + '.json'), '{}');
    const go = ({ node = 'printf "published=' + sha + '\\nrun=5\\nartifact=6\\nleast=1002\\n"', files = 1002, env = { AS_OF_INPUT: D1 }, where = cwd } = {}) => bash('Find the data day and its snapshots',
      'node() { ' + node + '; }\ngh() { [ "$2" = "repos/' + REPO + '/actions/artifacts/6/zip" ] && echo zip; }\nunzip() { mkdir -p "$4"; : > "$4/_manifest.json"; for ((i = 0; i < ' + files + '; i++)); do : > "$4/$i.json"; done; }', env, where);
    const good = go(); assert.deepEqual([good.status, good.output], [0, 'as_of=' + D1 + '\npublished=' + sha + '\n'], good.said);
    assert.equal(go({ env: { AS_OF_INPUT: '' } }).output, good.output, 'without an input the newest day before today');
    const few = go({ files: 1001 }); assert.deepEqual([few.status, few.output], [1, '']); assert.match(few.said, /only 1001 snapshots in run 5, the export of 2026-12-\d\d was made from 1002/);
    const none = go({ node: 'echo "::error::not published" >&2; return 1' }); assert.deepEqual([none.status, none.output], [1, '']); assert.match(none.said, /::error::not published/);
    const half = go({ node: 'echo run=5' }); assert.equal(half.status, 1); assert.match(half.said, /the proof of 2026-12-\d\d is incomplete/);
    const bare = fresh('bare'); fs.mkdirSync(path.join(bare, 'board-history')); assert.match(go({ env: { AS_OF_INPUT: '' }, where: bare }).said, /::error::no data day/, 'the reason is said, not only the exit');
  });
  await check('workflow: off by default, one group, pinned actions, publishing apart and only from main, no commit', () => {
    const yml = fs.readFileSync(path.join(__dirname, '../.github/workflows/official-store.yml'), 'utf8').replace(/\r\n/g, '\n'), jobs = Object.fromEntries(yml.split('\njobs:\n')[1].split(/^ {2}(?=[a-z]+:$)/m).filter(Boolean).filter((b) => /^[a-z]+:\n/.test(b)).map((b) => [b.split(':')[0], b]));
    assert.deepEqual(Object.keys(jobs), ['build', 'tidy', 'publish']);
    assert.match(jobs.build, /^ {4}if: github\.event_name == 'workflow_dispatch' \|\| vars\.W17_STORE == '1'$/m); assert.match(jobs.publish, /^ {4}if: inputs\.publish == true && github\.ref == 'refs\/heads\/main' && /m);
    assert.match(yml, /publish:\n(?: {8}.*\n)*? {8}default: false/); assert.match(yml, /\npermissions:\n {2}contents: read\n\n/); assert.match(yml, /\nconcurrency:\n {2}group: official-store\n/);
    assert.deepEqual([...yml.matchAll(/^ +(contents|actions): write/gm)].map((x) => x[1]), ['actions', 'contents']); assert.match(jobs.tidy, /actions: write/); assert.match(jobs.publish, /contents: write/);
    const uses = [...yml.matchAll(/uses: (\S+)/g)].map((x) => x[1]); assert.ok(uses.length >= 7 && uses.every((u) => /^actions\/[\w/-]+@[0-9a-f]{40}$/.test(u))); assert.doesNotMatch(yml, /git (push|commit)/);
    // Nothing else runs the store: no other workflow, no npm script, no program outside its own; a reader may only compare a downloaded archive. Comment lines run nothing.
    const root = path.join(__dirname, '..'), runs = /official-store-(?:inputs|build|pack|day)\b|official-store-net\b/, own = /[\\/]official-store(?:-[a-z]+)?\.(?:js|yml)$/, hits = [];
    for (const d of ['.github', 'scripts', 'lib', 'src', 'package.json']) { const at_ = path.join(root, d); for (const f of fs.statSync(at_).isFile() ? [at_] : fs.readdirSync(at_, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.(js|mjs|cjs|py|sh|yml|yaml)$/.test(e.name)).map((e) => path.join(e.parentPath, e.name))) if (!own.test(f)) for (const line of fs.readFileSync(f, 'utf8').split('\n')) if (!/^\s*(?:#|\/\/|\/?\*)/.test(line) && runs.test(line.replace(/node scripts\/official-store-pack\.js --verify /g, ''))) hits.push(path.relative(root, f) + ': ' + line.trim()); }
    assert.deepEqual(hits, []);
    const daily = fs.readFileSync(path.join(__dirname, '../.github/workflows/daily-pull.yml'), 'utf8'); for (const u of uses) assert.ok(daily.includes(u), u + ' is the pin of the daily pull');
    const steps_ = Object.values(jobs).flatMap((j) => j.split(/^ {6}- name: /m).slice(1)), holding = (what) => steps_.filter((s) => s.includes(what)).map((s) => s.split('\n')[0]);
    assert.ok(Object.values(jobs).every((j) => !/^ {4}env:/m.test(j)) && !/^env:/m.test(yml), 'no secret for a whole job'); assert.deepEqual(holding('secrets.'), ['Read what is new']);
    assert.deepEqual(holding('github.token'), ['Find the data day and its snapshots', 'Check and pack', 'Keep the two newest input folders', 'Publish the archive, read it back, then move the pointer']);
    assert.doesNotMatch(yml, /gh run (?:list|download)|--status success/, 'the colour of a pull proves nothing'); assert.match(jobs.tidy, /gh cache list --ref "\$GITHUB_REF" --key official-store-inputs-v1- /);
    assert.match(jobs.build, /=~ \^\[0-9\]\{1,3\}\$ \]\] \|\| \[ "\$MINUTES" -gt 280 \]/); assert.ok(Number(/timeout-minutes: (\d+)/.exec(jobs.build)[1]) >= 280 + 60, 'an hour for build and saving');
    // Each of these lines once and as it stands: what goes wrong without it is seen by nobody.
    const once = (job, line) => assert.equal(jobs[job].split(line).length, 2, line), read = steps_.find((s) => s.startsWith('Read what is new'));
    for (const line of ["awk -v t=\"$today\" '$0 < t'", 'found=$(node scripts/official-store-day.js --as-of "$as_of" --repo "$GITHUB_REPOSITORY")\n', 'gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$artifact/zip"', '--prices "prices/$AS_OF.json"\n', '          if [ "$code" -eq 0 ]; then echo "complete=yes" >> "$GITHUB_OUTPUT"; exit 0; fi\n          echo "complete=no" >> "$GITHUB_OUTPUT"\n', 'complete=yes', 'if [ "$FIRST" != yes ]; then', "if: steps.inputs.outputs.complete == 'yes'\n        env:\n          AS_OF",
      'node scripts/official-store-pack.js --verify "$RUNNER_TEMP/last/$last" --pointer "$RUNNER_TEMP/last/official-store.json"\n            tar -xzf', '--out "$RUNNER_TEMP/package" --commit "$GITHUB_SHA" "${before[@]}" "${went[@]}"\n', 'WENT_BACK: ${{ inputs.went_back }}', 'if ! [[ "$WENT_BACK" =~ ^[A-Z0-9.-]+(,[A-Z0-9.-]+)*$ ]]; then']) once('build', line);
    once('publish', 'node scripts/official-store-pack.js --verify "back/$NAME" --pointer package/official-store.json\n          gh release upload official-store package/official-store.json --clobber'); once('publish', 'gh release upload official-store "package/$NAME" "package/$NAME.sha256"\n');
    once('tidy', "--json id --jq '.[2:][].id' | while read -r id; do gh cache delete \"$id\"; done"); assert.equal(yml.split('gh cache').length, 3);
    assert.deepEqual(yml.match(/.*SEC_CONTACT.*/g).map((l) => l.trim()), ['SEC_CONTACT: ${{ secrets.SEC_CONTACT }}'], 'the contact is handed on and never named again'); assert.doesNotMatch(read, /set -\w*x|printenv|\benv\b(?!:)|\bexport\b/);
    assert.ok(jobs.publish.indexOf('--verify') < jobs.publish.lastIndexOf('official-store.json --clobber') && jobs.publish.split('--clobber').length === 2, 'the pointer goes last and is the only file written over');
  });

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('official-store: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
