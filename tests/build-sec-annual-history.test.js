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
const test = (name, run) => { try { run(); passed++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + String(e.message).split('\n').slice(0, 12).join('\n  ')); } };
const p10 = (n) => String(n).padStart(10, '0');

test('options: unknown ones, missing values and a part over the full file are refused', () => {
  for (const argv of [['--foo', '1'], ['--limit'], ['--zip', '--limit'], ['--limit', '0', '--out', 'x'], ['--limit', '5']]) assert.throws(() => B.parseArgs(argv), undefined, argv.join(' '));
  assert.equal(B.parseArgs(['--limit', '5', '--out', 'x.gz']).limit, 5);
  assert.equal(path.basename(B.parseArgs([]).out), 'sec-annual-history.jsonl.gz');
  assert.equal(B.parseArgs([]).allFilers, null);
});

test('a statement set is cut to the useful printed rows of the annual reports', () => {
  const sub = 'adsh\tcik\tsic\tform\tfiled\na-1\t77\t3571\t10-K\t20200201\na-2\t77\t3572\t10-Q\t20200501\na-3\t88\t\t10-K/A\t20200301\n';
  const pre = ['adsh\treport\tline\tstmt\tinpth\ttag\tversion\tplabel', 'a-1\t2\t5\tBS\t0\tAssets\tus-gaap/2019\tTotal assets', 'a-1\t2\t6\tBS\t1\tAssets\tus-gaap/2019\tin brackets', 'a-1\t2\t7\tBS\t0\tMyLoan\ta-1\tMortgage loan',
    'a-1\t2\t8\tBS\t0\tInventoryNet\tus-gaap/2019\tInventories', 'a-1\t9\t1\tUN\t0\tAssets\tus-gaap/2019\tx', 'a-2\t2\t5\tBS\t0\tAssets\tus-gaap/2019\tTotal assets', 'a-3\t4\t1\tCF\t0\tDepreciation\tus-gaap/2019\tDepreciation'].join('\r\n');
  const num = ['adsh\ttag\tversion\tddate\tqtrs\tuom\tsegments\tcoreg\tvalue\tfootnote', 'a-1\tMyLoan\ta-1\t20191231\t0\tUSD\t\t\t7.0000\t', 'a-1\tMyLoan\ta-1\t20191231\t0\tUSD\tLegalEntity=Sub;\tSub\t3.0000\t', 'a-1\tMyLoan\ta-1\t20181231\t0\tUSD\tLegalEntity=Sub;\tSub\t2.0000\t',
    'a-1\tAssets\tus-gaap/2019\t20191231\t0\tUSD\t\t\t9.0000\t', 'a-1\tAssets\tus-gaap/2019\t20181231\t0\tUSD\t\t\t\t', 'a-1\tAssets\tus-gaap/2019\t20191231\t0\tUSD\tBusinessSegments=A;\t\t4.0000\t', 'a-1\tAssets\tus-gaap/2019\t20191231\t0\tUSD\tA=1;B=2;\t\t4.0000\t',
    'a-1\tInventoryNet\tus-gaap/2019\t20191231\t0\tUSD\t\t\t\t', 'a-3\tDepreciation\tus-gaap/2019\t20191231\t1\tUSD\t\t\t\t', 'a-3\tDepreciation\tus-gaap/2019\t20191231\t4\tUSD\t\t\t\t'].join('\n');
  const lines = B.cutSet(Buffer.from(sub), Buffer.from(pre), Buffer.from(num)).split('\n');
  assert.deepEqual(lines, ['I\t0000000077\t3572', 'R\t0000000077\ta-1\tBS\t2005\t0\tAssets\tTotal assets', 'R\t0000000077\ta-1\tBS\t2007\t1\tMyLoan\tMortgage loan', 'R\t0000000088\ta-3\tCF\t4001\t0\tDepreciation\tDepreciation',
    // Beside company facts: the value of an own tag, a mark for another registrant (once), an empty cell, a value by part, a mark for several axes.
    'V\t0000000077\ta-1\tMyLoan\t2019-12-31\t0\tUSD\t\t7', 'V\t0000000077\ta-1\tMyLoan\t2019-12-31\t0\tUSD\t~other\t', 'V\t0000000077\ta-1\tAssets\t2018-12-31\t0\tUSD\t\t',
    'V\t0000000077\ta-1\tAssets\t2019-12-31\t0\tUSD\tBusinessSegments=A\t4', 'V\t0000000077\ta-1\tAssets\t2019-12-31\t0\tUSD\t~parts\t', 'V\t0000000088\ta-3\tDepreciation\t2019-12-31\t1\tUSD\t\t']);
  assert.deepEqual(B.rowsByFiling([lines[2], lines[4], lines[6]]), { rows: { 'a-1': [{ statement: 'BS', line: 2007, own: true, tag: 'MyLoan', label: 'Mortgage loan' }] },
    figures: { 'a-1': [{ tag: 'MyLoan', end: '2019-12-31', flow: false, unit: 'USD', part: '', val: 7 }, { tag: 'Assets', end: '2018-12-31', flow: false, unit: 'USD', part: '', val: null }] } });
});

test('tickers by filer', () => {
  assert.deepEqual([...B.tickersByCik({ 0: { cik_str: 5, ticker: 'A' }, 1: { cik_str: 5, ticker: 'A-B' }, 2: { cik_str: 0, ticker: 'X' } })], [['0000000005', ['A', 'A-B']]]);
});

/** Runs the script on a local archive; every closed quarter up to 2099 lies in the cache, so nothing is fetched whatever the date. */
function build(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-annual-history-')), at = (n) => path.join(dir, n);
  try {
    fs.mkdirSync(at('cache'));
    const rows = [109198, 34088].flatMap((cik) => Object.entries(fixture(cik).rows).flatMap(([accn, list]) => list.map((r) => ['R', p10(cik), accn, r.statement, r.line, r.own ? 1 : 0, r.tag, r.label].join('\t'))));
    for (let y = 2009; y < 2100; y++) for (let q = 1; q <= 4; q++) fs.writeFileSync(at('cache/' + y + 'q' + q + '.cut.gz'), zlib.gzipSync(y === 2026 && q === 1 ? ['I\t' + p10(109198) + '\t5651', ...rows].join('\n') : ''));
    const tickers = { a: { cik_str: 109198, ticker: 'TJX' }, b: { cik_str: 2115436, ticker: 'XOM' } };
    for (let i = 1; i <= 5000; i++) tickers[i] = { cik_str: 9000000 + i, ticker: 'T' + i };
    fs.writeFileSync(at('tickers.json'), JSON.stringify(tickers));
    fs.writeFileSync(at('facts.zip'), baueZip(files));
    const run = spawnSync(process.execPath, [SCRIPT, '--zip', at('facts.zip'), '--tickers', at('tickers.json'), '--cache', at('cache'), '--out', at('out.gz'), '--all-filers', at('all.gz'), '--workers', '2'], { encoding: 'utf8', env: { ...process.env, SEC_CONTACT: 'test test@example.com' } });
    const read = (n) => (fs.existsSync(at(n)) ? zlib.gunzipSync(fs.readFileSync(at(n))).toString('utf8').trim().split('\n').map((l) => JSON.parse(l)) : null);
    return { status: run.status, log: run.stdout + run.stderr, out: read('out.gz'), all: read('all.gz') };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const entry = (cik) => ({ name: 'CIK' + p10(cik) + '.json', inhalt: JSON.stringify(fixture(cik).facts) });

test('a run writes one row per filer with a ticker and joins a changed registrant', () => {
  const { status, log, out, all } = build([entry(109198), entry(34088), entry(2115436), { name: 'CIK0009000001.json', inhalt: '{"cik":9000001,"facts":{}}' }]);
  assert.equal(status, 0, log);
  assert.deepEqual(out.map((r) => [r.cik, r.tickers, r.sic]), [['0000109198', ['TJX'], '5651'], ['0002115436', ['XOM'], null]]);
  assert.deepEqual([out[1].predecessors[0].cik, out[1].years[0].end, out[1].years[0].cik, out[1].years[0].f.netIncome.v], ['0000034088', '2025-12-31', '0000034088', 28844000000]);
  assert.deepEqual(all.map((r) => [r.cik, r.continuedBy]), [['0000034088', '0002115436'], ['0000109198', undefined], ['0002115436', undefined]]);
});

test('an unreadable entry refuses the output', () => {
  const { status, log, out, all } = build([entry(109198), { name: 'CIK0009000002.json', inhalt: '{"cik":' }]);
  assert.equal(status, 1);
  assert.match(log, /unreadable, nothing written/);
  assert.deepEqual([out, all], [null, null]);
});

test('nothing that scores, exports or runs by itself reads the file', () => {
  const own = new Set(['lib/sec-annual-history.js', 'scripts/build-sec-annual-history.js']), found = [];
  const scan = (dir, deep) => { for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const name = path.posix.join(dir, e.name);
    if (e.isDirectory()) { if (deep) scan(name, true); } else if (/\.(c?js|mjs|ya?ml|sh|ps1|py)$/.test(e.name) && !own.has(name) && /sec-annual-history/.test(fs.readFileSync(path.join(ROOT, name), 'utf8'))) found.push(name);
  } };
  scan('.', false);
  for (const dir of ['src', 'lib', 'scripts', 'discovery', '.github']) scan(dir, true);
  assert.deepEqual(found, []);
});

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
