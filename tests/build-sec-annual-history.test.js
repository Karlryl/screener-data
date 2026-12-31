'use strict';
/**
 * scripts/build-sec-annual-history.js: the options, the cut of a statement set, a full run on a small local archive (no network), and that
 * nothing which scores, exports or runs daily reads the output file.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { baueZip } = require('./helpers/zip-fixture.js');
const { fixture } = require('./helpers/sec-annual-history-fixture.js');
const ROOT = path.join(__dirname, '..'), SCRIPT = path.join(ROOT, 'scripts', 'build-sec-annual-history.js');
const B = require(SCRIPT);

let failed = 0, passed = 0;
const tests = [], test = (name, run) => tests.push([name, run]);
const p10 = (n) => String(n).padStart(10, '0');

test('options: unknown ones, missing values and a part over the full file are refused', () => {
  for (const argv of [['--foo', '1'], ['--limit'], ['--zip', '--limit'], ['--limit', '0', '--out', 'x'], ['--limit', '5'], ['--accept-loss'], ['--accept-loss', ' '], ['--newest-quarter', '2026-3'], ['--newest-quarter', '2026q5']]) assert.throws(() => B.parseArgs(argv), undefined, argv.join(' '));
  assert.equal(B.parseArgs(['--limit', '5', '--out', 'x.gz']).limit, 5);
  assert.deepEqual([B.parseArgs([]).newestQuarter, B.parseArgs(['--newest-quarter', '2026q3']).newestQuarter], [null, '2026q3']);
  assert.equal(path.basename(B.parseArgs([]).out), 'sec-annual-history.jsonl.gz');
  assert.equal(B.parseArgs([]).allFilers, null);
});

test('a statement set is cut to the useful printed rows of the annual reports', () => {
  const sub = 'adsh\tcik\tsic\tform\tfiled\tperiod\taciks\na-1\t77\t3571\t10-K\t20200201\t20191231\t99 98\na-2\t77\t3572\t10-Q\t20200501\t20200331\na-4\t77\t3572\t10-Q/A\t20200502\t20190930\na-3\t88\t\t10-K/A\t20200301\t20191231\n';
  const pre = ['adsh\treport\tline\tstmt\tinpth\ttag\tversion\tplabel', 'a-1\t2\t5\tBS\t0\tAssets\tus-gaap/2019\tTotal assets', 'a-1\t2\t6\tBS\t1\tAssets\tus-gaap/2019\tin brackets', 'a-1\t2\t7\tBS\t0\tMyLoan\ta-1\tMortgage loan',
    'a-1\t2\t8\tBS\t0\tInventoryNet\tus-gaap/2019\tInventories', 'a-1\t9\t1\tUN\t0\tAssets\tus-gaap/2019\tx', 'a-2\t2\t5\tBS\t0\tAssets\tus-gaap/2019\tTotal assets', 'a-3\t4\t1\tCF\t0\tDepreciation\tus-gaap/2019\tDepreciation'].join('\r\n');
  const num = ['adsh\ttag\tversion\tddate\tqtrs\tuom\tsegments\tcoreg\tvalue\tfootnote', 'a-1\tMyLoan\ta-1\t20191231\t0\tUSD\t\t\t7.0000\t', 'a-1\tMyLoan\ta-1\t20191231\t0\tUSD\tLegalEntity=Sub;\tSub\t3.0000\t', 'a-1\tMyLoan\ta-1\t20181231\t0\tUSD\tLegalEntity=Sub;\tSub\t2.0000\t',
    'a-1\tAssets\tus-gaap/2019\t20191231\t0\tUSD\t\t\t9.0000\t', 'a-1\tAssets\tus-gaap/2019\t20181231\t0\tUSD\t\t\t\t', 'a-1\tAssets\tus-gaap/2019\t20191231\t0\tUSD\tBusinessSegments=A;\t\t4.0000\t', 'a-1\tAssets\tus-gaap/2019\t20191231\t0\tUSD\tA=1;B=2;\t\t4.0000\t',
    'a-1\tInventoryNet\tus-gaap/2019\t20191231\t0\tUSD\t\t\t\t', 'a-3\tDepreciation\tus-gaap/2019\t20191231\t1\tUSD\t\t\t\t', 'a-3\tDepreciation\tus-gaap/2019\t20191231\t4\tUSD\t\t\t\t'].join('\n');
  const lines = B.cutSet(Buffer.from(sub), Buffer.from(pre), Buffer.from(num)).split('\n');
  assert.deepEqual(lines.splice(0, 2), ['J\t0000000099\ta-1\t2019-12-31', 'J\t0000000098\ta-1\t2019-12-31']);
  assert.deepEqual(lines, ['I\t0000000077\t3572', 'Q\t0000000077\t2020-03-31\t2020-05-01\t10-Q', 'R\t0000000077\ta-1\tBS\t2005\t0\tAssets\tTotal assets', 'R\t0000000077\ta-1\tBS\t2007\t1\tMyLoan\tMortgage loan', 'R\t0000000088\ta-3\tCF\t4001\t0\tDepreciation\tDepreciation',
    // Beside company facts: the value of an own tag, a mark for another registrant (once), an empty cell, a value by part, a mark for several axes.
    'V\t0000000077\ta-1\tMyLoan\t2019-12-31\t0\tUSD\t\t7', 'V\t0000000077\ta-1\tMyLoan\t2019-12-31\t0\tUSD\t~other\t', 'V\t0000000077\ta-1\tAssets\t2018-12-31\t0\tUSD\t\t',
    'V\t0000000077\ta-1\tAssets\t2019-12-31\t0\tUSD\tBusinessSegments=A\t4', 'V\t0000000077\ta-1\tAssets\t2019-12-31\t0\tUSD\t~parts\t', 'V\t0000000088\ta-3\tDepreciation\t2019-12-31\t1\tUSD\t\t']);
  assert.deepEqual(B.rowsByFiling([lines[3], lines[5], lines[7]]), { rows: { 'a-1': [{ statement: 'BS', line: 2007, own: true, tag: 'MyLoan', label: 'Mortgage loan' }] },
    figures: { 'a-1': [{ tag: 'MyLoan', end: '2019-12-31', flow: false, unit: 'USD', part: '', val: 7 }, { tag: 'Assets', end: '2018-12-31', flow: false, unit: 'USD', part: '', val: null }] }, joint: [] });
  assert.deepEqual(B.rowsByFiling(['J\t0000000099\ta-1\t2019-12-31']), { rows: {}, figures: {}, joint: [{ accn: 'a-1', end: '2019-12-31' }] });
});

test('the cut sets are handed on by filer, whatever the order and the letters of their lines', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-annual-history-')), a = '\t' + p10(7) + '\t', b = '\t' + p10(8) + '\t';
  try {
    const sets = { '2009q1': ['I' + a + '3571', 'Q' + a + '2009-03-31\t2009-05-01\t10-Q', 'R' + a + 'x\tBS\t1\t0\tAssets\tÉquité – “total”', 'R' + a + 'x\tBS\t2\t0\tCash\tCash', 'R' + b + 'y\tBS\t1\t0\tAssets\tAssets', 'V' + a + 'x\tAssets\t2009-12-31\t0\tUSD\t\t'], '2009q2': ['I' + a + '3572', 'Q' + a + '2008-12-31\t2009-06-01\t10-Q', 'V' + b + 'y\tAssets\t2009-12-31\t0\tUSD\t\t5', 'J' + b + 'z\t2009-12-31'] };
    for (let q = 1; q <= 4; q++) fs.writeFileSync(path.join(dir, '2009q' + q + B.CUT), zlib.gzipSync((sets['2009q' + q] || []).join('\n')));
    const got = await B.statementRows(dir, new Date('2010-01-15')), lines = (cik) => got.rows.get(p10(cik)).flatMap((x) => x.toString('utf8').split('\n'));
    assert.deepEqual(lines(7), sets['2009q1'].filter((l) => /^[RV]/.test(l) && l.includes(a)));
    assert.deepEqual(lines(8), [sets['2009q1'][4], sets['2009q2'][2], sets['2009q2'][3]]);
    assert.deepEqual([got.rows.size, got.industry.get(p10(7)), got.quarters.get(p10(7))], [2, '3572', { end: '2009-03-31', filed: '2009-05-01', form: '10-Q' }]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the turn of the year: a set SEC has not published is named and left out, and a named newest quarter gives the same rows on any day', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-annual-history-')), bulk = require('../scripts/fetch-secbulk.js'), size = bulk.groesse, log = console.log, asked = [], said = [];
  let answer = 'HEAD HTTP 404';
  bulk.groesse = async (url) => { asked.push(url.match(/(\d{4}q\d)\.zip$/)[1]); throw new Error(answer); };
  const read = async (day, newest) => {
    asked.length = said.length = 0;
    console.log = (x) => said.push(x);
    try { const got = await B.statementRows(dir, new Date(day), newest); return [got.rows.get(p10(7)).length, [...asked], [...said]]; } catch (e) { return [e.message, [...asked]]; } finally { console.log = log; }
  };
  try {
    for (let y = 2009; y <= 2026; y++) for (let q = 1; q <= 4; q++) if (y < 2026 || q < 4) fs.writeFileSync(path.join(dir, y + 'q' + q + B.CUT), zlib.gzipSync(y === 2026 && q === 3 ? 'R\t' + p10(7) + '\tx\tBS\t1\t0\tAssets\tAssets' : ''));
    assert.deepEqual(await read('2026-12-31T23:59:59Z'), [1, [], []]);
    assert.deepEqual(await read('2027-01-01T00:00:00Z'), [1, ['2026q4'], ['statement set 2026q4 not published yet']]);
    // Another answer is no sign that the set is not there yet.
    answer = 'HEAD HTTP 503';
    assert.deepEqual(await read('2027-01-01T00:00:00Z'), ['HEAD HTTP 503', ['2026q4']]);
    answer = 'HEAD HTTP 404';
    for (const day of ['2026-12-31T23:59:59Z', '2027-01-01T00:00:00Z', '2028-06-01T00:00:00Z']) assert.deepEqual(await read(day, '2026q3'), [1, [], []], day);
    // A named quarter has to be closed, and there.
    assert.deepEqual(await read('2026-12-31T23:59:59Z', '2026q4'), ['--newest-quarter 2026q4 is no closed quarter since 2009', []]);
    assert.deepEqual(await read('2027-01-01T00:00:00Z', '2026q4'), ['HEAD HTTP 404', ['2026q4']]);
  } finally { bulk.groesse = size; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('tickers by filer', () => {
  assert.deepEqual([...B.tickersByCik({ 0: { cik_str: 5, ticker: 'A' }, 1: { cik_str: 5, ticker: 'A-B' }, 2: { cik_str: 0, ticker: 'X' } })], [['0000000005', ['A', 'A-B']]]);
});

/** Runs the script on a local archive; every closed quarter up to 2099 lies in the cache, so nothing is fetched whatever the date. */
function build(files, { present = null, args = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-annual-history-')), at = (n) => path.join(dir, n);
  try {
    fs.mkdirSync(at('cache'));
    const rows = [109198, 34088].flatMap((cik) => Object.entries(fixture(cik).rows).flatMap(([accn, list]) => list.map((r) => ['R', p10(cik), accn, r.statement, r.line, r.own ? 1 : 0, r.tag, r.label].join('\t'))));
    for (let y = 2009; y < 2100; y++) for (let q = 1; q <= 4; q++) fs.writeFileSync(at('cache/' + y + 'q' + q + B.CUT), zlib.gzipSync(y === 2026 && q === 1 ? ['I\t' + p10(109198) + '\t5651', 'Q\t' + p10(109198) + '\t2026-05-02\t2026-05-29\t10-Q', ...rows].join('\n') : ''));
    const tickers = { a: { cik_str: 109198, ticker: 'TJX' }, b: { cik_str: 2115436, ticker: 'XOM' }, c: { cik_str: 1141391, ticker: 'MA' } };
    for (let i = 1; i <= 5000; i++) tickers[i] = { cik_str: 9000000 + i, ticker: 'T' + i };
    fs.writeFileSync(at('tickers.json'), JSON.stringify(tickers));
    fs.writeFileSync(at('facts.zip'), baueZip(files));
    if (present) fs.writeFileSync(at('out.gz'), present);
    const run = spawnSync(process.execPath, [SCRIPT, '--zip', at('facts.zip'), '--tickers', at('tickers.json'), '--cache', at('cache'), '--out', at('out.gz'), '--all-filers', at('all.gz'), '--workers', '2', ...args], { encoding: 'utf8', env: { ...process.env, SEC_CONTACT: 'test test@example.com' } });
    if (present && run.status) return { status: run.status, log: run.stdout + run.stderr, untouched: fs.readFileSync(at('out.gz')).equals(present) && !fs.existsSync(at('all.gz')) };
    const read = (n) => (fs.existsSync(at(n)) ? zlib.gunzipSync(fs.readFileSync(at(n))).toString('utf8').trim().split('\n').map((l) => JSON.parse(l)) : null);
    return { status: run.status, log: run.stdout + run.stderr, out: read('out.gz'), all: read('all.gz') };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const entry = (cik) => ({ name: 'CIK' + p10(cik) + '.json', inhalt: JSON.stringify(fixture(cik).facts) });

test('a run writes one row per filer with a ticker and joins a changed registrant', () => {
  const { status, log, out, all } = build([entry(109198), entry(34088), entry(2115436), { name: 'CIK0009000001.json', inhalt: '{"cik":9000001,"facts":{}}' }]);
  assert.equal(status, 0, log);
  assert.deepEqual(out.map((r) => [r.cik, r.tickers, r.sic]), [['0000109198', ['TJX'], '5651'], ['0002115436', ['XOM'], null]]);
  assert.deepEqual(out[0].interim, { reason: 'report-not-in-company-facts', end: '2026-05-02', filed: '2026-05-29', form: '10-Q' });
  assert.deepEqual([out[1].predecessors[0].cik, out[1].years[0].end, out[1].years[0].cik, out[1].years[0].f.netIncome.v], ['0000034088', '2025-12-31', '0000034088', 28844000000]);
  assert.deepEqual(all.map((r) => [r.cik, r.continuedBy]), [['0000034088', '0002115436'], ['0000109198', undefined], ['0002115436', undefined]]);
});

test('an unreadable entry refuses the output', () => {
  const { status, log, out, all } = build([entry(109198), { name: 'CIK0009000002.json', inhalt: '{"cik":' }]);
  assert.equal(status, 1);
  assert.match(log, /unreadable, nothing written/);
  assert.deepEqual([out, all], [null, null]);
});

test('a readable result that holds less than the present file does not replace it', () => {
  const file = (rows) => zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join('\n') + '\n'), full = build([entry(109198), entry(34088), entry(2115436)]).out, tjx = full[0], card = build([entry(1141391)]).out[0];
  const cut = JSON.parse(JSON.stringify(fixture(1141391).facts)), last = card.years[0].end;
  // An older archive: every report after the year before is missing. Read without an error, and one year short.
  for (const node of Object.values(cut.facts['us-gaap'])) for (const [unit, list] of Object.entries(node.units)) node.units[unit] = list.filter((f) => f.filed <= last);
  const older = { name: 'CIK' + p10(1141391) + '.json', inhalt: JSON.stringify(cut) };
  const cases = { 'a part of the filers': [[entry(109198)], /0002115436 is gone/], 'an older archive': [[older], new RegExp('0001141391 ends on ' + card.years[1].end + ' instead of ' + last), [card]], 'an entry without facts': [[entry(109198), { name: 'CIK' + p10(2115436) + '.json', inhalt: '{"cik":2115436,"facts":{}}' }], /0002115436 is gone/] };
  for (const [name, [files, says, present = full]] of Object.entries(cases)) {
    const { status, log, untouched } = build(files, { present: file(present) });
    assert.deepEqual([status, untouched], [1, true], name + '\n' + log);
    assert.match(log, says, name + "\n" + log);
  }
  // One new year does not make up for a lost old one.
  const extra = { ...tjx, years: [...tjx.years, { ...tjx.years[tjx.years.length - 1], end: '2001-01-27' }] };
  assert.match(build([entry(109198), entry(34088), entry(2115436)], { present: file([extra, full[1]]) }).log, /0000109198 has \d+ periods up to/);
  // Not readable: nothing can be compared.
  assert.equal(build([entry(109198)], { present: file(full).subarray(0, 900) }).status, 1);
  const said = build([entry(109198)], { present: file(full), args: ['--accept-loss', 'Exxon left out on purpose'] });
  assert.deepEqual([said.status, said.out.map((r) => r.cik)], [0, ['0000109198']]);
  assert.match(said.log, /Accepted because: Exxon left out on purpose/);
  assert.equal(build([entry(109198), entry(34088), entry(2115436)], { present: file(full) }).status, 0);
});

test('losses against the present file, one by one', () => {
  const of = (o) => new Map(Object.entries(o).map(([k, [periods, newest]]) => [k, { periods, newest }]));
  const old = of({ a: [['2023-12-31', '2024-12-31'], '2025-09-30'] });
  assert.deepEqual(B.lossesOf(old, of({ a: [['2023-12-31', '2024-12-31', '2025-12-31'], '2025-12-31'], b: [['2025-12-31'], '2025-12-31'] })), []);
  assert.deepEqual(B.lossesOf(old, of({ a: [['2023-12-31', '2024-12-28'], '2025-09-30'] })), []);
  assert.equal(B.lossesOf(old, of({ b: [['2024-12-31'], '2025-09-30'] })).length, 1);
  assert.equal(B.lossesOf(old, of({ a: [['2023-12-31', '2024-12-31'], '2025-06-30'] })).length, 1);
  assert.equal(B.lossesOf(old, of({ a: [['2024-12-31', '2025-12-31'], '2025-12-31'] })).length, 1);
  // As many years, but another one; figures of a year that are gone, or that come from an older report than before.
  assert.equal(B.lossesOf(old, of({ a: [['2022-12-31', '2024-12-31'], '2025-09-30'] })).length, 1);
  const held = (cells) => new Map([['a', { periods: ['2024-12-31'], newest: '2024-12-31', held: { '2024-12-31': cells } }]]), was = held({ netIncome: '2025-03-15', operatingCashFlow: '2025-02-15' });
  assert.deepEqual(B.lossesOf(was, held({ netIncome: '2025-03-15', operatingCashFlow: '2026-02-15', assets: '2026-02-15' })), []);
  assert.match(B.lossesOf(was, held({ netIncome: '2025-02-15', operatingCashFlow: '2025-02-15' }))[0], /netIncome older/);
  assert.match(B.lossesOf(was, held({ netIncome: '2025-03-15' }))[0], /operatingCashFlow empty/);
});

test('nothing that scores, exports or runs by itself reads the file', () => {
  const own = new Set(['lib/sec-annual-history.js', 'lib/sec-annual-owners.js', 'lib/sec-interim.js', 'scripts/build-sec-annual-history.js']), found = [];
  const scan = (dir, deep) => { for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const name = path.posix.join(dir, e.name);
    if (e.isDirectory()) { if (deep) scan(name, true); } else if (/\.(c?js|mjs|ya?ml|sh|ps1|py)$/.test(e.name) && !own.has(name) && /sec-annual-history/.test(fs.readFileSync(path.join(ROOT, name), 'utf8'))) found.push(name);
  } };
  scan('.', false);
  for (const dir of ['src', 'lib', 'scripts', 'discovery', '.github']) scan(dir, true);
  assert.deepEqual(found, []);
});

(async () => {
  for (const [name, run] of tests) { try { await run(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + String(e.message).split('\n').slice(0, 12).join('\n  ')); } }
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed || !passed ? 1 : 0);
})();
