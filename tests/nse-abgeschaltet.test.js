#!/usr/bin/env node
'use strict';
/**
 * The data of the Indian exchange NSE stays switched off (owner decision of 23.12.2026).
 *
 * No workflow, script, library or adapter calls an address of the exchange, the removed files do not come back, and the
 * exchange-quarter step returns nothing for Indian listings. The hand tables in configs/ are data and not scanned: their
 * Indian rows carry links to the companies' own reports as the source of a corrected figure.
 * The alignment of the discovery sources is guarded in tests/discovery-quellen-reihenfolge.test.js.
 *
 * Run: node tests/nse-abgeschaltet.test.js   (exit 0/1)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);

const CODE = /\.(js|cjs|mjs|ts|py|ya?ml|sh|ps1)$|(^|\/)package(-lock)?\.json$/i;
const ADDRESS = /nseindia|nsearchives/i;
const REMOVED = [
  /^\.github\/workflows\/nse[^/]*$/, /^discovery\/nse[^/]*$/, /^lib\/nse[^/]*$/, /^scripts\/[^/]*(nse-quarters|nse-shadow|inannual)[^/]*$/,
  /^external-data\/exchange-quarters\/in\.json$/, /^external-data\/in-secannual\.json$/, /^tests\/fixtures\/in-nse-/, /^tests\/fixtures\/nse-quarters\//,
];

/** Code files (tests excluded, they may name the address) that call the exchange. */
const callers = (list, read) => list.filter(f => CODE.test(f) && !f.startsWith('tests/') && ADDRESS.test(read(f)));
const returned = list => list.filter(f => REMOVED.some(re => re.test(f)));
const readTracked = f => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; } };

const scanned = files.filter(f => CODE.test(f) && !f.startsWith('tests/'));
for (const dir of ['.github/workflows/', 'scripts/', 'lib/', 'discovery/', 'src/scoring/']) assert.ok(scanned.some(f => f.startsWith(dir)), dir + ' is scanned');
assert.ok(scanned.includes('refresh-universe.js') && scanned.length > 300, `the code of the repository is scanned (${scanned.length} files)`);
assert.deepEqual(callers(files, readTracked), [], 'no code calls an address of the exchange');
const present = files.filter(f => fs.existsSync(path.join(ROOT, f)));
assert.deepEqual(returned(present), [], 'the removed files stay removed');

// Break once, on an invented list: a new caller and every returned path are found, ordinary neighbours are not.
const invented = { 'scripts/x.js': "fetch('https://www.nseindia.com/api')", '.github/workflows/y.yml': 'curl https://nsearchives.nseindia.com', 'lib/z.js': '// NSE: the Yahoo exchange code NSI',
  'configs/table.json': 'https://nsearchives.nseindia.com/a.pdf' };
assert.deepEqual(callers(Object.keys(invented), f => invented[f]), ['scripts/x.js', '.github/workflows/y.yml']);
const back = ['.github/workflows/nse-quarters.yml', 'discovery/nse-in.js', 'lib/nse-quarters.js', 'scripts/fetch-nse-quarters.js', 'scripts/nse-shadow-report.js',
  'scripts/build-inannual.js', 'external-data/exchange-quarters/in.json', 'external-data/in-secannual.json', 'tests/fixtures/in-nse-X.xml', 'tests/fixtures/nse-quarters/X.xml'];
assert.deepEqual(returned([...back, 'external-data/exchange-quarters/br.json', 'scripts/build-krannual.js', 'lib/dividenden-zwillinge.js']), back);

// The India fill stays off: the exchange-quarter step returns no result for NSE or BSE rows in any mode (moved here from
// the removed restatement test).
const X = require('../lib/exchange-quarter-check');
assert.ok(!Object.keys(X.policy).some(k => /india|^nse|^in$/i.test(k)), 'the policy has no block for India');
const snap = ticker => ({ meta: { ticker }, timeseries: { revenueQ: [1], revenueQEnds: ['2026-09-30'] } });
for (const ticker of ['BOSCHLTD.NS', 'BOSCHLTD.BO']) {
  assert.equal(X.evaluate(snap(ticker), { stores: {} }), null, ticker);
  for (const mode of ['fill-only', 'active']) {
    const out = X.applyExchangeCheck(snap(ticker), { mode, context: { stores: {} } });
    assert.equal(out.result, null, `${ticker} ${mode}`);
    assert.deepEqual(out.snapshot, snap(ticker), `${ticker} ${mode} unchanged`);
  }
}
assert.notEqual(X.evaluate(snap('600000.SS'), { stores: {} }), null, 'not vacuous: a Chinese listing is evaluated');

console.log(`nse-abgeschaltet: ${scanned.length} code files without a call to the exchange, removed files absent, India fill off`);
