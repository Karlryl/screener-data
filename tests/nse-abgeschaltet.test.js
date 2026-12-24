#!/usr/bin/env node
'use strict';
/**
 * The data of the Indian exchange NSE stays switched off (owner decision of 23.12.2026).
 *
 * No workflow, script, library, adapter, page or setting carries an address of the exchange, the removed files do not come
 * back, and the exchange-quarter step returns nothing for Indian listings. A link that only names a source is allowed: in
 * a comment of its own, and in configs/ under the evidence keys (sources, source, quote, reason, note), where the hand
 * tables link the companies' own reports behind a corrected figure. Tests, docs and reports are not scanned.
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

const CODE = /\.(js|cjs|mjs|ts|py|ya?ml|sh|ps1|cmd|bat|html?)$/i;
const SETTING = /^(?:[^/]+|(?:\.claude|\.github|config|configs|discovery|lib|scripts|src)\/.+)\.json$/i; // stored data (prices, histories) is no setting
const NOT_SCANNED = /^(tests|docs|reports|audit-reports)\//;
const ADDRESS = /nseindia|nsearchives/i;
const EVIDENCE = new Set(['sources', 'source', 'quote', 'reason', 'note']);
const REMOVED = [
  /^\.github\/workflows\/nse[^/]*$/, /^discovery\/nse[^/]*$/, /^lib\/nse[^/]*$/, /^scripts\/[^/]*(nse-quarters|nse-shadow|inannual)[^/]*$/,
  /^external-data\/exchange-quarters\/in\.json$/, /^external-data\/in-secannual\.json$/, /^tests\/fixtures\/in-nse-/, /^tests\/fixtures\/nse-quarters\//,
];

/** The text without whole-line and trailing comments. A comment needs its marker at the start of the line or between
 *  spaces, so an address after '//' in a string stays visible. */
function withoutComments(file, text) {
  if (/\.(js|cjs|mjs|ts|html?)$/i.test(file)) {
    return text.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, '').replace(/^[ \t]*<!--[\s\S]*?-->/gm, '').replace(/(^|[ \t])\/\/[ \t].*$/gm, '');
  }
  if (/\.(cmd|bat)$/i.test(file)) return text.replace(/^[ \t]*(rem\b|::).*$/gim, '');
  return text.replace(/(^|[ \t])#[ \t].*$/gm, '');
}
/** All strings and keys of a settings file; in configs/ without the evidence of a hand table. */
function settingText(file, text) {
  let doc;
  try { doc = JSON.parse(text); } catch { return text; }
  const out = [], walk = v => {
    if (typeof v === 'string') out.push(v);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (file.startsWith('configs/') && EVIDENCE.has(k)) continue; out.push(k); walk(x); }
  };
  walk(doc);
  return out.join('\n');
}
const isScanned = f => !NOT_SCANNED.test(f) && (CODE.test(f) || SETTING.test(f));
/** Files that carry an address of the exchange outside comments and evidence. */
const callers = (list, read) => list.filter(f => {
  if (!isScanned(f)) return false;
  const text = read(f);
  return ADDRESS.test(text) && ADDRESS.test(CODE.test(f) ? withoutComments(f, text) : settingText(f, text));
});
const returned = list => list.filter(f => REMOVED.some(re => re.test(f)));
const readTracked = f => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; } };

const scanned = files.filter(isScanned);
for (const dir of ['.github/workflows/', 'scripts/', 'lib/', 'discovery/', 'src/scoring/']) assert.ok(scanned.some(f => f.startsWith(dir)), dir + ' is scanned');
for (const f of ['refresh-universe.js', 'index.html', 'codex-auftrag.cmd', 'package.json', 'configs/scoring-mode.json']) assert.ok(scanned.includes(f), f + ' is scanned');
assert.ok(scanned.length > 300, `the code of the repository is scanned (${scanned.length} files)`);
assert.deepEqual(callers(files, readTracked), [], 'no code calls an address of the exchange');
const present = files.filter(f => fs.existsSync(path.join(ROOT, f)));
assert.deepEqual(returned(present), [], 'the removed files stay removed');

// Break once, on invented files: every way to call the exchange is found, a link that only names a source is not.
const A = 'https://www.nseindia.com/api';
const calls = {
  'scripts/a.js': `fetch('${A}') // list`, 'scripts/b.js': "fetch('https:' + '//www.nseindia.com/api')", 'lib/c.js': `const u = [\n  '${A}',\n];`,
  '.github/workflows/d.yml': `  - run: curl ${A}`, 'scripts/e.py': `get("${A}")`, 'f.cmd': `curl ${A}`, 'g.html': `<script>fetch("${A}")</script>`,
  'configs/h.json': JSON.stringify({ endpoint: A }), 'package.json': JSON.stringify({ scripts: { nse: 'curl ' + A } }), 'config/i.json': JSON.stringify({ sources: [{ url: A }] }),
  'scripts/j.js': `const g = 'x/*';\nfetch('${A}');\nconst h = '*/x';`, 'configs/k.json': '{ broken ' + A,
};
const links = {
  'scripts/a.js': `// Source: ${A}\nconst x = 1; // see ${A}`, 'lib/b.js': `/**\n * Source: ${A}\n */\nconst x = 1;`, '.github/workflows/c.yml': `# Source: ${A}\non: push # ${A}`,
  'd.cmd': `REM ${A}\n:: ${A}`, 'e.html': `<!-- ${A} -->\n<p>x</p>`, 'configs/f.json': JSON.stringify({ cases: [{ value: 1, sources: [{ url: A, quote: A }], reason: A }] }),
  'lib/g.js': '// NSE: the Yahoo exchange code NSI', 'docs/h.html': A, 'reports/i.json': JSON.stringify({ url: A }), 'tests/j.js': `fetch('${A}')`, 'prices/k.json': JSON.stringify({ url: A }),
};
assert.deepEqual(callers(Object.keys(calls), f => calls[f]), Object.keys(calls), 'every call is found');
assert.deepEqual(callers(Object.keys(links), f => links[f]), [], 'a source link is no call');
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

console.log(`nse-abgeschaltet: ${scanned.length} code and settings files without a call to the exchange, removed files absent, India fill off`);
