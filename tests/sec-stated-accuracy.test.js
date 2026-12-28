'use strict';
// tests/sec-stated-accuracy.test.js: how exactly a filing states an amount, from the precision files of SEC's notes data sets (W17, method question 9).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib'), { spawnSync } = require('node:child_process');
const { statedAccuracy, accuracyOf, withAccuracy } = require('../lib/sec-stated-accuracy.js');
const { officialStatements } = require('../lib/sec-official-statements.js');
const A = '0000000001-26-000001', B = '0000000002-26-000001';
const row = (accn, tag, day, value, dcml, more = {}) => [accn, tag, 'us-gaap/2026', day, more.qtrs || '0', more.uom || 'USD', '0x00000000', '', '0.0', '0.0', value.toFixed(4), String(dcml), '0'];
function files(num, name = '2026-08.json.gz') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accuracy-'));
  fs.writeFileSync(path.join(dir, name), zlib.gzipSync(JSON.stringify({ month: '2026-08', columns: { sub: ['adsh', 'cik'], num: [] }, sub: [[A, '1'], [B, '2']], num })));
  return dir;
}

test('kept are the amounts of a day that a filing states more roughly than its finest ones, by firm', async () => {
  const dir = files([row(A, 'Assets', '20250630', 1500e6, -5), row(B, 'Assets', '20250630', 900e6, -6), row(A, 'Cash', '20260630', 1234e3, -3), row(A, 'Assets', '20260630', 1400e6, -3), row(A, 'Revenues', '20260630', 70e6, -5, { qtrs: '1' }), row(A, 'CommonStockShares', '20260630', 70e6, -6, { uom: 'shares' }), row(B, 'Cash', '20260630', 12e6, -6)]);
  try {
    const all = await statedAccuracy(dir, path.join(dir, 'kept'));
    assert.deepEqual(accuracyOf(all, '0000000001'), { [A]: { 'Assets|202506|0': [1500e6, 50000] } });
    assert.deepEqual([accuracyOf(all, 2), accuracyOf(all, 3), accuracyOf(undefined, 1)], [{ [B]: {} }, undefined, undefined], 'a filing in the files without a rougher amount is known all the same');
    assert.equal(accuracyOf(await statedAccuracy(dir, path.join(dir, 'other'), (cik) => cik === 2), 1), undefined, 'only the firms asked for');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const none = fs.mkdtempSync(path.join(os.tmpdir(), 'accuracy-'));
  try { await assert.rejects(statedAccuracy(none, path.join(none, 'kept')), /no precision files/); } finally { fs.rmSync(none, { recursive: true, force: true }); }
  const other = files([['a', 'b']]);
  try { await assert.rejects(statedAccuracy(other, path.join(other, 'kept')), /no amount/, 'another form of the files is an error, not a firm without rounding'); } finally { fs.rmSync(other, { recursive: true, force: true }); }
});

test('whole dollars count where a filing is printed in them, not where it states a few amounts so (Ingles, Nutex)', async () => {
  const cash = (accn, n, dcml) => Array.from({ length: n }, (_, i) => row(accn, 'Row' + i, '20240928', 1234567 + i, dcml));
  const dir = files([...cash(A, 9, 0), row(A, 'Assets', '20220930', 2295511e3, -3), row(A, 'AccountsReceivableNetCurrent', '20221231', 57.8e6, -5), ...cash(B, 30, -3), row(B, 'Par', '20240928', 100, 0), row(B, 'Fee', '20240928', 1, 2), row(B, 'Debt', '20240928', 5e6, -5)]);
  try {
    const all = await statedAccuracy(dir, path.join(dir, 'kept'));
    assert.deepEqual(accuracyOf(all, 1), { [A]: { 'Assets|202209|0': [2295511e3, 500], 'AccountsReceivableNetCurrent|202212|0': [57.8e6, 50000] } });
    assert.deepEqual(accuracyOf(all, 2), { [B]: { 'Debt|202409|0': [5e6, 50000] } });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the amounts of a firm come together from several files', async () => {
  const dir = files([row(A, 'Assets', '20250630', 15e8, -5), row(A, 'Cash', '20260630', 1234e3, -3)]), next = files([row(B, 'Assets', '20250630', 9e8, -6), row(B, 'Cash', '20260630', 1234e3, -3)], '2026-09.json.gz');
  try {
    fs.copyFileSync(path.join(next, '2026-09.json.gz'), path.join(dir, '2026-09.json.gz'));
    const both = zlib.gunzipSync(fs.readFileSync(path.join(dir, '2026-09.json.gz'))).toString().replace('["' + B + '","2"]', '["' + B + '","1"]'); fs.writeFileSync(path.join(dir, '2026-09.json.gz'), zlib.gzipSync(both));
    assert.deepEqual(accuracyOf(await statedAccuracy(dir, path.join(dir, 'kept')), 1), { [A]: { 'Assets|202506|0': [15e8, 50000] }, [B]: { 'Assets|202506|0': [9e8, 5e5] } });
  } finally { for (const d of [dir, next]) fs.rmSync(d, { recursive: true, force: true }); }
});

const D = '2025-06-30', E = '2026-06-30', K = '202506|0', f = (accn, end, val) => ({ end, val, accn, form: '10-Q', filed: accn === 'old' ? '2025-08-01' : '2026-08-01' });
/** Two reports of a made-up firm: 'old' prints June 2025 in thousands, 'next' repeats its total assets as `now`. */
function firm(now) {
  const gaap = {}, sheet = (accn, end, amounts) => [{ kind: 'balance', tol: 500, rows: Object.entries(amounts).map(([c, cells]) => { for (const [d, v] of Object.entries(cells)) ((gaap[c] ||= { units: { USD: [] } }).units.USD).push(f(accn, d, v)); return { concept: 'us-gaap:' + c, label: { Assets: 'Total assets', StockholdersEquity: "Total stockholders' equity", Liabilities: 'Total liabilities', LiabilitiesAndStockholdersEquity: "Total liabilities and stockholders' equity" }[c], values: Object.fromEntries(Object.entries(cells).map(([d, v]) => [d.slice(0, 4) + d.slice(5, 7) + '|0', v])) }; }) }];
  const both = (v) => ({ [E]: 1700001e3, ...(v && { [D]: v }) });
  const prints = { old: sheet('old', D, { Assets: { [D]: 1534559e3 }, Liabilities: { [D]: 534559e3 }, StockholdersEquity: { [D]: 1000000e3 }, LiabilitiesAndStockholdersEquity: { [D]: 1534559e3 } }),
    next: sheet('next', E, { Assets: both(now), Liabilities: { [E]: 600001e3 }, StockholdersEquity: { [E]: 1100000e3 }, LiabilitiesAndStockholdersEquity: { [E]: 1700001e3 } }) };
  gaap.NetIncomeLoss = { units: { USD: [{ ...f('old', D, 7e6), start: '2025-04-01' }, { ...f('next', E, 8e6), start: '2026-04-01' }] } };
  return { gaap, prints };
}

test('an amount stated in tenths of a million repeats the figure; without the statement, or with another amount, it does not (Franklin Electric, Primoris)', () => {
  const read = (now, stated) => {
    const { gaap, prints } = firm(now);
    Object.assign(prints, withAccuracy(prints, stated && { next: stated }));
    const c = officialStatements({ cik: 1, facts: { 'us-gaap': gaap } }, { asOf: '2026-12-19', prints }).balance.find((r) => r.end === D).assets;
    return c.value ?? c.reason;
  };
  const other = 'later-filing-prints-another-figure', close = 'later-filing-prints-a-close-figure-rounding-not-proven', at = (v, half = 50000) => ({ ['Assets|' + K]: [v, half] });
  assert.equal(read(1534600e3, at(1534600e3)), 1534559e3);
  assert.equal(read(1534600e3, undefined), close, 'nothing stated: the zeros prove nothing');
  assert.equal(read(1534600e3, {}), other, 'stated as exactly as the rest of the filing');
  assert.equal(read(1534600e3, at(1534700e3)), other, 'stated for another amount');
  assert.equal(read(1534500e3, at(1534500e3)), close, 'cut off, not rounded: within one unit');
  assert.equal(read(1534700e3, at(1534700e3)), other, 'more than one unit (Blackbaud)');
  const before = [{ kind: 'balance', rows: [{ concept: 'us-gaap:Assets', label: 'Total assets', values: { [K]: 5 } }] }], copy = JSON.stringify(before);
  withAccuracy({ next: before }, { next: at(5) });
  assert.equal(JSON.stringify(before), copy, 'the printed statements stay as they are');
});

test('a whole run of the report reads the precision files and leaves none of its working files behind', () => {
  const dir = files([row(A, 'Assets', '20250630', 1534600e3, -5), row(A, 'Assets', '20260630', 1700001e3, -3)]), p = (...x) => path.join(dir, ...x), gz = (file, x) => fs.writeFileSync(p(file), zlib.gzipSync(JSON.stringify(x)));
  try {
    const { gaap, prints } = firm(1534600e3), cik = '0000000001', text = JSON.stringify({ cik: 1, facts: { 'us-gaap': gaap } }).replaceAll('"next"', JSON.stringify(A));
    for (const d of ['sec/facts', 'sec/subs', 'print/' + cik, 'snaps', 'tmp', 'precision']) fs.mkdirSync(p(d), { recursive: true });
    fs.renameSync(p('2026-08.json.gz'), p('precision', '2026-08.json.gz'));
    gz('sec/facts/' + cik + '.json.gz', JSON.parse(text)); gz('print/' + cik + '/a.json.gz', { old: prints.old, [A]: prints.next });
    gz('sec/subs/' + cik + '.json.gz', { cik, formerNames: [], filings: { files: [], recent: { form: [], filingDate: [], reportDate: [], items: [], accessionNumber: [] } } });
    fs.writeFileSync(p('sec/ciks.json'), JSON.stringify({ ciks: { [cik]: ['ONE'] } })); fs.writeFileSync(p('u.json'), JSON.stringify({ rows: [{ t: 'ONE', b: 'tech' }] })); fs.writeFileSync(p('snaps/ONE.json'), JSON.stringify({ meta: {}, timeseries: {} }));
    const run = (...more) => {
      const x = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'sec-official-report.js'), '--sec', p('sec'), '--universe', p('u.json'), '--snapshots', p('snaps'), '--as-of', '2026-12-19', '--print', p('print'), '--out', p('out'), '--workers', '1', ...more], { encoding: 'utf8', env: { ...process.env, TEMP: p('tmp'), TMP: p('tmp'), TMPDIR: p('tmp') } });
      const c = JSON.parse(zlib.gunzipSync(fs.readFileSync(p('out/statements.ndjson.gz'))).toString().split('\n')[0]).balance?.find((b) => b.end === D)?.assets;
      return c ? c.value ?? c.reason : x.stderr + x.stdout;
    };
    assert.equal(run(), 'later-filing-prints-a-close-figure-rounding-not-proven');
    assert.equal(run('--precision', p('precision')), 1534559e3);
    assert.deepEqual(fs.readdirSync(p('tmp')), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
