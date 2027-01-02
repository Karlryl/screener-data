'use strict';
// tests/us-start-list.test.js: which US listings without a board start in the official chain, and that the chain is unchanged without them (W17).
// The firms are cut from the SEC files of 22.12.2026 (tests/fixtures/us-start-list.json), with the rows that look like a fund kept.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { inStartList, startList, revenueInFacts } = require('../lib/us-start-list.js');
const { listings: packListings } = require('../scripts/sic-reading-packs.js');
const { firms, facts } = require('./fixtures/us-start-list.json');
const sizeRows = require('./fixtures/official-size/listings.json');
const codeMap = require('../configs/sic-board-map.json'), codeRelease = require('../configs/sic-code-release.json');
const ROOT = path.join(__dirname, '..'), asOf = '2026-12-19', US = 'United States';
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + e.message.split('\n').slice(0, 14).join('\n  ')); } };

const copy = (t, edit) => { const x = structuredClone(firms[t]); edit?.(x); return x; };
const row = (t, more) => ({ t, n: t, c: US, ...more });
/** Runs the list over given firms (by any one ticker) and rows; every ticker of a firm is linked, as in ciks.json. */
function decide(rows, subs, more = {}) {
  const byCik = new Map(subs.map((s) => [s.cik, s])), ciks = Object.fromEntries(subs.map((s) => [s.cik, s.tickers]));
  const r = startList({ rows, ciks, subsOf: (cik) => byCik.get(cik), earlier: {}, codeMap, codeRelease, asOf, noCik: rows.map((x) => x.t).filter((t) => !subs.some((s) => s.tickers.includes(t))), ...more });
  return { ...r, of: (t) => { const s = r.started.find((x) => x.ticker === t); return s ? 'start' : r.out.find((x) => x.ticker === t)?.reason; } };
}
const one = (t, edit) => decide([row(t)], [copy(t, edit)]);
const bankCopy = (edit) => copy('ABCB', (s) => { s.sic = '6021'; edit?.(s); });   // Ameris itself files under 6022, which needs reading
const add = (s, form, filingDate, fileNumber) => { const r = s.filings.recent; r.form.unshift(form); r.filingDate.unshift(filingDate); r.fileNumber.unshift(fileNumber); r.accessionNumber.unshift('x'); r.reportDate.unshift(''); };
const drop = (s, re) => { const r = s.filings.recent, keep = r.form.map((f) => !re.test(f)); for (const k of Object.keys(r)) r[k] = r[k].filter((_, i) => keep[i]); };

test('a bank and an insurer are out by their code, with code and title', () => {
  assert.deepEqual([decide([row('ABCB')], [bankCopy()]).of('ABCB'), one('ALL', (s) => { s.sic = '6361'; }).of('ALL')], ['excluded-by-code:bank', 'excluded-by-code:insurer']);
  const { sic, title } = decide([row('ABCB')], [bankCopy()]).out[0].evidence;
  assert.deepEqual([sic, title], ['6021', 'NATIONAL COMMERCIAL BANKS']);
});
test('a code that needs reading excludes nobody', () => {
  for (const [t, sic] of [['ABCB', '6022'], ['T', '4812'], ['T', '4813'], ['ALL', '6311'], ['ALL', '6331'], ['AFL', '6321'], ['RITM', '6798'], ['T', '4822'], ['T', '4841'], ['T', '4899'], ['ABCB', '6141'], ['ABCB', '6199'], ['ABCB', '']]) assert.equal(one(t, (s) => { s.sic = sic; }).of(t), 'start', t + ' ' + sic);
});
test('a changed title or a changed release takes the exclusion back', () => {
  const titles = structuredClone(codeMap); titles.codes['6021'].title = 'BANKS AND OTHERS';
  assert.throws(() => decide([row('ABCB')], [bankCopy()], { codeMap: titles }), /another title/);
  const release = structuredClone(codeRelease); release.codes['6021'] = { ...release.codes['6282'], definitionRead: 'industry' };
  assert.equal(decide([row('ABCB')], [bankCopy()], { codeRelease: release }).of('ABCB'), 'start');
});
test('a fund is out by a fund form under its own number; a 10-K of the year 2000 does not save it', () => {
  assert.deepEqual([one('UTF').of('UTF'), one('NUV').of('NUV')], ['fund', 'fund']);
  assert.match(one('UTF').out[0].evidence.number, /^811-/);
  assert.equal(one('UTF', (s) => drop(s, /^(N-(CSR|CEN|2)|NPORT)/)).of('UTF'), 'no-periodic-report', 'a voting record, a bond or a proxy is not enough');
});
test('a fund code with fund forms is a fund even beside a 10-K', () => {
  const both = (sic) => one('UTF', (s) => { s.sic = sic; add(s, '10-K', '2026-02-20', '001-1'); }).of('UTF');
  assert.deepEqual([both('6726'), both('0000'), both('2834')], ['fund', 'fund', 'start']);
});
test('a business development company files 10-K and is told by its number 814-', () => {
  assert.deepEqual([one('OCSL').of('OCSL'), one('OCSL').out[0].evidence.kind], ['fund', 'business-development-company']);
  assert.equal(one('TSLX').of('TSLX'), 'fund', 'its reports stand under 001-, its bond under 814-');
  assert.equal(one('OCSL', (s) => add(s, 'N-54C', '2026-12-01', '814-00755')).of('OCSL'), 'start', 'the election was withdrawn');
  assert.equal(one('OCSL', (s) => add(s, 'N-54C', '2026-12-21', '814-00755')).of('OCSL'), 'fund', 'after the data day');
});
test('operating firms with fund forms or fund numbers in their list start', () => {
  const lennar = decide([row('LEN'), row('LEN-B')], [copy('LEN-B')]);
  assert.deepEqual([one('RITM').of('RITM'), lennar.of('LEN')], ['start', 'start'], 'N-PX under 028-');
  assert.equal(one('KKR').of('KKR'), 'start', 'forms 3 and 4 under 811- and 814-');
  assert.equal(one('KKR', (x) => { add(x, '4', '2026-10-01', '814-01483'); add(x, 'SCHEDULE 13G', '2026-10-01', '814-01483'); }).of('KKR'), 'start', 'an insider report about a business development company');
  assert.equal(one('NPK').of('NPK'), 'start', 'an N-2 under 811- of 2006');
  assert.equal(one('OZK').of('OZK'), 'no-periodic-report', 'a bank that reports to another authority is no fund');
  assert.equal(one('OZK', (x) => add(x, 'N-2', '2026-10-01', '333-1')).of('OZK'), 'no-periodic-report', 'a fund form without the number of a fund');
  for (const t of ['KKR', 'RITM']) assert.ok(firms[t].filings.recent.fileNumber.some((n) => /^(811|814|028)-/.test(n)), t + ' keeps its trap row');
});
test('no periodic report by the data day; a quarterly report or a successor notice starts without an annual one; a cut list proves nothing', () => {
  const bare = (more) => one('AVLN', (s) => { drop(s, /^(10-|8-K12)/); more?.(s); });
  assert.equal(bare().of('AVLN'), 'no-periodic-report');
  for (const form of ['10-Q', '8-K12B']) { const r = bare((s) => add(s, form, '2026-11-02', '001-1')); assert.deepEqual([r.of('AVLN'), r.started[0].notes], ['start', ['no-annual-report-yet']], form); }
  assert.equal(bare((s) => add(s, '10-K', asOf, '001-1')).of('AVLN'), 'start');
  assert.equal(bare((s) => add(s, '10-K', '2026-12-20', '001-1')).of('AVLN'), 'no-periodic-report', 'filed after the data day');
  const cut = bare((s) => { s.filings.files = [{ name: 'older' }]; });
  assert.deepEqual([cut.of('AVLN'), cut.started[0].notes], ['start', ['no-annual-report-in-a-cut-filing-list']]);
  const young = one('UTF', (s) => { s.filings.files = [{ name: 'older' }]; const r = s.filings.recent, keep = r.filingDate.map((d) => d > '2026-06-01'); for (const k of Object.keys(r)) r[k] = r[k].filter((_, i) => keep[i]); });
  assert.equal(young.of('UTF'), 'start', 'a list that reaches back half a year does not show that there is no 10-K');
});
test('the second listing of a firm names the one on a board, whatever the order of the file', () => {
  for (const rows of [[row('GOOGL', { b: 'software-comm-services' }), row('GOOG')], [row('GOOG'), row('GOOGL', { b: 'software-comm-services' })]]) {
    const r = decide(rows, [copy('GOOG')]);
    assert.deepEqual([r.started.length, r.out.length, r.of('GOOG'), r.out[0].evidence], [0, 1, 'second-listing', { main: { ticker: 'GOOGL', board: 'software-comm-services' }, mainStands: 'on-a-board' }]);
  }
});
test('a line of a firm that stands on a board abroad: over the counter it is a second listing, on a US exchange it starts and says so', () => {
  const line = (exchange) => decide([row('FIV.DE', { n: 'Fiserv, Inc.', b: 'it-services' }), row('FISV', { n: 'FISERV INC' }), row('KKR', { n: 'KKR & Co. Inc.' }), row('KKRX', { n: 'KKR & Co. Inc.', b: 'financials' })], [copy('FISV', (s) => { s.tickers = ['FISV']; s.exchanges = [exchange]; }), copy('KKR')]);
  const abroad = { ticker: 'FIV.DE', board: 'it-services' }, otc = line('OTC'), listed = line('Nasdaq');
  assert.deepEqual([otc.out.map((x) => [x.ticker, x.reason, x.evidence]), otc.of('KKR')], [[['FISV', 'second-listing', { main: abroad, mainStands: 'on-a-board-abroad' }]], 'start']);
  assert.deepEqual([listed.started.map((x) => [x.ticker, x.alsoOnBoard]), listed.out], [[['FISV', [abroad]], ['KKR', undefined]], []]);
  assert.equal(line(null).of('FISV'), 'second-listing', 'no exchange named is no exchange');
});
test('without a board one listing of a firm starts: exchange before over the counter, then the ticker', () => {
  const pick = (exchanges, rows) => { const r = decide(rows, [copy('GOOG', (s) => { s.exchanges = exchanges; })]); assert.equal(r.started.length, 1); assert.equal(r.out[0].evidence.mainStands, 'on-the-start-list'); return r.started[0].ticker; };
  const both = [row('GOOGL'), row('GOOG')];
  assert.deepEqual([pick(['Nasdaq', 'Nasdaq'], both), pick(['Nasdaq', 'Nasdaq'], [...both].reverse()), pick(['Nasdaq', 'OTC'], both), pick([null, 'NYSE'], both)], ['GOOG', 'GOOG', 'GOOGL', 'GOOG']);
  // A firm that is out is out with its reason for every listing, not as a second listing of one that is out.
  const bank = decide([row('AAA'), row('AAB')], [bankCopy((s) => { s.tickers = ['AAA', 'AAB']; })]);
  assert.deepEqual(bank.out.map((x) => x.reason), ['excluded-by-code:bank', 'excluded-by-code:bank']);
});
test('a preferred series is no common stock and never the main listing', () => {
  const r = decide([row('T-PA'), row('T')], [copy('T', (s) => { s.sic = '7389'; })]);
  assert.deepEqual([r.of('T-PA'), r.of('T')], ['not-common-stock', 'start']);
  assert.equal(decide([row('KEY-PK')], [], { earlier: { 'KEY-PK': { cik: '0000091576', name: 'KEYCORP' } } }).of('KEY-PK'), 'not-common-stock', 'also when the ticker list lacks it');
});
test('no CIK today: left the SEC list with its earlier CIK, or never on it', () => {
  const r = decide([row('AES'), row('ASBH')], [], { earlier: { AES: { cik: '0000874761', name: 'AES CORP' } } });
  assert.deepEqual([r.of('AES'), r.out[0].evidence.earlierCik, r.of('ASBH')], ['left-sec-ticker-list', '0000874761', 'no-cik']);
  const renamed = decide([row('HLX')], [copy('KKR')], { earlier: { HLX: { cik: firms.KKR.cik, name: 'OLD NAME' } } });
  assert.deepEqual([renamed.out[0].evidence.tickersToday, r.out[0].evidence.tickersToday], [firms.KKR.tickers, null], 'a renamed firm shows its ticker of today; not looked up is null');
  assert.throws(() => decide([row('NEWCO')], [], { noCik: [] }), /never looked up/);
});
test('Fiserv and Trupanion start; the word of the vendor is not read', () => {
  const rows = ['FISV', 'TRUP', 'ALL', 'UTF'].map((t) => row(t)), subs = rows.map((r) => copy(r.t, (s) => { if (r.t === 'ALL') s.sic = '6361'; })), plain = decide(rows, subs);
  assert.deepEqual(plain.started.map((s) => s.ticker), ['FISV', 'TRUP']);
  assert.deepEqual([plain.started[0].annualReport.form, plain.started[0].annualReport.filed.slice(0, 4)], ['10-K', '2026']);
  const labelled = decide(rows.map((r) => ({ ...r, s: 'Insurance', aus: ['insurer'], mc: 1 })), subs);
  assert.deepEqual([labelled.started, labelled.out], [plain.started, plain.out]);
});
test('only US listings without suffix and board are answered; a ticker twice, two CIKs or a broken list stop the run', () => {
  const r = decide([row('FISV', { b: 'it-services' }), row('TRUP', { c: 'Canada' }), row('KKR.DE'), row('KKR')], ['FISV', 'TRUP', 'KKR'].map((t) => copy(t)));
  assert.deepEqual([r.started.map((s) => s.ticker), r.out], [['KKR'], []]);
  assert.throws(() => decide([row('KKR'), row('KKR')], [copy('KKR')]), /twice/);
  assert.throws(() => decide([row('KKR')], [copy('KKR'), copy('FISV', (s) => { s.tickers = ['KKR']; })]), /two CIKs/);
  assert.throws(() => one('KKR', (s) => { delete s.filings.recent.fileNumber; }), /not readable/);
  assert.throws(() => one('KKR', (s) => { delete s.filings.files; }), /not readable/, 'a list that does not say whether it is cut');
  assert.throws(() => one('KKR', (s) => drop(s, /./)), /not readable/, 'an empty list');
});
test('revenue in the facts: positive within the newest five quarters, known on the data day', () => {
  assert.deepEqual([revenueInFacts(facts.FISV, firms.FISV, asOf), revenueInFacts(facts.CRVS, firms.CRVS, asOf)], [true, false]);
  const only = (x) => revenueInFacts({ facts: { 'us-gaap': { Revenues: { units: { USD: [{ start: '2026-07-01', end: '2026-09-30', val: 5, filed: '2026-11-04', ...x }] } } } } }, firms.CRVS, asOf);
  assert.deepEqual([only({}), only({ val: 0 }), only({ start: '2025-04-01', end: '2025-06-30' }), only({ start: '2025-07-01', end: '2025-09-30' }), only({ filed: '2026-12-20' })], [true, false, null, true, null]);
  assert.deepEqual([revenueInFacts({}, firms.FISV, asOf), revenueInFacts(null, firms.FISV, asOf)], [null, null], 'no facts are not the same as no revenue');
  assert.equal(revenueInFacts(facts.FISV, { filings: { recent: { form: ['8-K'], filingDate: ['2026-10-01'], accessionNumber: ['x'], reportDate: ['2026-09-30'], fileNumber: ['001-1'] }, files: [] } }, asOf), null);
});
test('the predicate: a board in either shape, or started', () => {
  assert.deepEqual([{ b: 'x' }, { board: 'x' }, { start: true }, { b: 'x', start: true }, {}, { board: null }, { start: false }, { start: 'no' }].map(inStartList), [true, true, true, true, false, false, false, false]);
});

test('shadow: only the scripts of the official chain know the start list', () => {
  const chain = ['us-start-list', 'sec-official-report', 'report-dates-report', 'sic-sector-report', 'sic-reading-packs', 'sec-cover-text-fetch', 'sec-new-shares-report', 'sec-official-shares-report', 'official-size-report', 'official-admission-report'];
  const own = new Set(['lib/us-start-list.js', ...chain.map((n) => 'scripts/' + n + '.js')]);
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name]));
  const files = [...['src', 'lib', 'scripts', 'methods', '.github'].flatMap(walk), ...fs.readdirSync(ROOT)].filter((f) => /\.(c?js|mjs|py|ya?ml|ps1|sh)$|^package\.json$/.test(f));
  assert.ok(files.length > 300, 'the scan saw the repository');
  assert.deepEqual(files.filter((f) => /us-start-list/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')) !== own.has(f)), []);
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'us-start-')), p = (...x) => path.join(dir, ...x);
const put = (f, v) => { fs.mkdirSync(path.dirname(p(f)), { recursive: true }); fs.writeFileSync(p(f), Buffer.isBuffer(v) ? v : typeof v === 'string' ? v : JSON.stringify(v)); };
const read = (f) => JSON.parse(fs.readFileSync(p(f), 'utf8'));
const run = (script, ...args) => { const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), ...args], { cwd: ROOT, encoding: 'utf8' }); return { status: r.status, err: r.stderr }; };
try {
  const used = ['FISV', 'CRVS', 'ABCB', 'KKR'];
  for (const t of used) { put('sec/subs/' + firms[t].cik + '.json.gz', zlib.gzipSync(JSON.stringify(t === 'ABCB' ? bankCopy() : firms[t]))); if (facts[t]) put('sec/facts/' + firms[t].cik + '.json.gz', zlib.gzipSync(JSON.stringify(facts[t]))); }
  put('sec/ciks.json', { fetchedAt: '2026-12-22T05:48:28.870Z', noCik: ['ACA', 'NOCIK'], ciks: Object.fromEntries(used.map((t) => [firms[t].cik, firms[t].tickers])) });
  const universe = { schema: 'findash-export/v1', rows: [row('KKR', { b: 'financials', sc: 50 }), row('FISV', { aus: ['no-sector'] }), row('ABCB', { aus: ['balance-sheet-bank'] }), row('CRVS', { aus: ['no-revenue'] }), row('ACA'), row('ADS.DE', { b: 'consumer-discretionary' }), row('NOCIK', { b: 'energy' })] };
  put('u.json', universe);

  test('script: same shape, only started rows change, every listing once; the reason of the vendor stands in the report alone', () => {
    const r = run('us-start-list.js', '--sec', p('sec'), '--universe', p('u.json'), '--as-of', asOf, '--out', p('start'));
    assert.equal(r.status, 0, r.err);
    const list = read('start/start-list.json'), report = read('start/report.json');
    assert.deepEqual(read('start/universum.json'), { ...universe, rows: universe.rows.map((x) => (['FISV', 'CRVS'].includes(x.t) ? { ...x, start: true } : x)) });
    assert.deepEqual(list.started.map((s) => [s.ticker, s.noRevenueInFacts]), [['FISV', undefined], ['CRVS', true]]);
    assert.deepEqual([report.listingsWithoutBoard, report.started, report.out, report.outByReason], [4, 2, 2, { 'excluded-by-code:bank': 1, 'left-sec-ticker-list': 1 }]);
    assert.equal(report.byVendorReason['no-sector -> start'], 1);
    assert.ok(!JSON.stringify(list).includes('no-sector'));
    // Run over its own output it gives the same answer.
    assert.equal(run('us-start-list.js', '--sec', p('sec'), '--universe', p('start/universum.json'), '--as-of', asOf, '--out', p('again')).status, 0);
    assert.deepEqual(read('again/start-list.json'), list);
  });
  test('script: a missing filing list or facts file is no silent answer; wrong arguments end with 2', () => {
    put('u2.json', { rows: [row('AVLN')] }); put('sec2/ciks.json', { fetchedAt: '2026-12-22T05:48:28.870Z', noCik: [], ciks: { [firms.AVLN.cik]: ['AVLN'] } });
    assert.equal(run('us-start-list.js', '--sec', p('sec2'), '--universe', p('u2.json'), '--as-of', asOf, '--out', p('none')).status, 1);
    assert.ok(!fs.existsSync(p('none')));
    put('sec2/subs/' + firms.AVLN.cik + '.json.gz', zlib.gzipSync(JSON.stringify(copy('AVLN', (s) => add(s, '10-K', '2026-03-01', '001-1')))));
    assert.equal(run('us-start-list.js', '--sec', p('sec2'), '--universe', p('u2.json'), '--as-of', asOf, '--out', p('none')).status, 0);
    assert.deepEqual([read('none/start-list.json').started[0].notes, read('none/start-list.json').started[0].noRevenueInFacts], [['no-companyfacts-file'], undefined]);
    assert.equal(run('us-start-list.js', '--sec', p('sec')).status, 2);
    // Fetched before the data day, or empty: every ticker would read as one that has left.
    for (const [i, bad] of [{ fetchedAt: '2026-12-18T05:00:00Z' }, { fetchedAt: null }, { ciks: {} }, { noCik: undefined }].entries()) {
      put('sec2/ciks.json', { fetchedAt: '2026-12-22T05:48:28.870Z', noCik: [], ciks: { [firms.AVLN.cik]: ['AVLN'] }, ...bad });
      const r = run('us-start-list.js', '--sec', p('sec2'), '--universe', p('u2.json'), '--as-of', asOf, '--out', p('old' + i));
      assert.deepEqual([r.status, /ciks\.json is empty/.test(r.err), fs.existsSync(p('old' + i))], [1, true, false]);
    }
  });

  // The chain on a small universe: with rows off the boards, without them, and with started rows.
  const onlyBoards = { ...universe, rows: universe.rows.filter((x) => x.b) }, started = { ...universe, rows: universe.rows.map((x) => (['FISV', 'CRVS'].includes(x.t) ? { ...x, start: true } : x)) };
  for (const [name, u] of [['off', universe], ['boards', onlyBoards], ['started', started]]) put(name + '.json', u);
  put('history/' + asOf + '/x.json', { board: 'x', date: asOf, cohort: { profitable: [], unprofitable: [] } }); put('calendar.json', {}); fs.mkdirSync(p('sec/print')); fs.mkdirSync(p('snaps'));
  const file = (f) => fs.readFileSync(p(f)).toString('base64');
  test('report dates: without started rows as before; a started one stands beside the boards with board null', () => {
    for (const u of ['off', 'boards', 'started']) { const r = run('report-dates-report.js', '--sec', p('sec'), '--universe', p(u + '.json'), '--history', p('history'), '--calendar', p('calendar.json'), '--as-of', asOf, '--out', p('dates-' + u)); assert.equal(r.status, 0, r.err); }
    for (const f of ['listings.json', 'report.json']) assert.equal(file('dates-off/' + f), file('dates-boards/' + f));
    assert.ok(!('startedListings' in read('dates-off/report.json')));
    assert.deepEqual(read('dates-started/listings.json').map((r) => [r.ticker, r.board]), [['CRVS', null], ['FISV', null], ['KKR', 'financials']]);
    const { boardListings, startedListings, notLinked } = read('dates-started/report.json');
    assert.deepEqual([boardListings, startedListings, notLinked], [5, 2, { withSuffix: 1, withoutCik: ['NOCIK'] }]);
  });
  test('statements: the same', () => {
    for (const u of ['off', 'boards', 'started']) run('sec-official-report.js', '--sec', p('sec'), '--universe', p(u + '.json'), '--snapshots', p('snaps'), '--as-of', asOf, '--print', p('sec/print'), '--out', p('st-' + u), '--workers', '1');
    for (const f of ['listings.json', 'report.json', 'statements.ndjson.gz', 'pruefliste.csv']) assert.equal(file('st-off/' + f), file('st-boards/' + f), f);
    assert.deepEqual(read('st-started/listings.json').map((r) => [r.ticker, r.board]), [['CRVS', null], ['FISV', null], ['KKR', 'financials']]);
    assert.deepEqual([read('st-started/report.json').boardListings, read('st-started/report.json').startedListings], [5, 2]);
  });
  test('reading packs and sector report: the same', () => {
    const packs = (u) => packListings(p('sec'), p(u + '.json')).rows;
    assert.deepEqual(packs('off'), packs('boards'));
    assert.deepEqual(packs('started').map((r) => r.ticker), ['KKR', 'FISV', 'CRVS']);
    put('left.json', { rows: [row('A.DE', { b: 'x' }), row('B.DE'), row('C', { b: 'x' }), row('D'), row('E', { start: true })] });
    assert.equal(run('sic-sector-report.js', '--sec', p('sec'), '--universe', p('left.json'), '--snapshots', p('snaps'), '--as-of', asOf, '--out', p('sector')).status, 0);
    assert.deepEqual(read('sector/report.json').notLinked, { foreignSuffix: { onBoard: 1, outside: 1 }, withoutCik: { onBoard: ['C', 'E'], outside: 1 } });
  });
  test('size: a started row counts where the shares report counts it; without the mark the counts differ and the run stops', () => {
    const [a, b] = structuredClone(sizeRows.filter((r) => r.cik)).filter((r, i, all) => all.findIndex((x) => x.cik === r.cik) === i);
    const size = (name, second, count) => {
      const rows = [{ ...a, board: 'x' }, { ...b, board: null, ...second }];
      put(name + '/listings.json', rows); put(name + '/report.json', { asOf, board: { listings: count } }); put(name + '/shares.ndjson.gz', zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join('\n'))); put('fsn/2026-11.json.gz', zlib.gzipSync(JSON.stringify({ sub: [], num: [], txt: [], dim: [] })));
      const r = run('official-size-report.js', '--shares', p(name), '--fsn', p('fsn'), '--as-of', asOf, '--floor', '800000000', '--out', p(name + '-out'));
      return r.status ? r.err : read(name + '-out/listings.json').map((x) => { assert.deepEqual(Object.keys(x.price), ['value', 'currency', 'day'], 'the daily store takes the price from every row, started or not'); assert.ok(x.sinceCount); return [x.board, x.start]; });
    };
    assert.deepEqual(size('s1', {}, 1), [['x', undefined], [null, undefined]]);
    assert.deepEqual(size('s2', { start: true }, 2), [['x', undefined], [null, true]]);
    assert.match(size('s3', {}, 2), /Board count differs/);
    assert.match(size('s4', { start: true }, 1), /Board count differs/);
  });
  test('the cover of a started listing is read, that of a listing not started is not', () => {
    const { selectedFirms } = require('../scripts/sec-cover-text-fetch.js'), at = path.join(dir, 'cover');
    fs.mkdirSync(at);
    const rows = [['A', { board: 'x' }], ['B', { board: null, start: true }], ['C', { board: null }]].map(([ticker, over], i) => ({ ticker, cik: '000000000' + (i + 1), value: 1, ...over }));
    fs.writeFileSync(path.join(at, 'listings.json'), JSON.stringify(rows));
    fs.writeFileSync(path.join(at, 'shares.ndjson.gz'), require('node:zlib').gzipSync(rows.map((r) => JSON.stringify({ cik: r.cik, value: 1 })).join('\n') + '\n'));
    assert.deepEqual(selectedFirms(at).map((x) => x.cik), ['0000000001', '0000000002']);
  });
} finally { fs.rmSync(dir, { recursive: true, force: true }); }

console.log('us-start-list: ' + passed + ' passed, ' + failed + ' failed');
process.exitCode = failed ? 1 : 0;
