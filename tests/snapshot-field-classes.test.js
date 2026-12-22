'use strict';

// Run standalone: node tests/snapshot-field-classes.test.js (exit 0 green, 1 red).
// Guard of the class list of all snapshot fields (W17 step s0a, configs/snapshot-field-classes.json).
// Red for: a path without a class, a path with two classes, an entry nobody writes or reads any more.
// Runs without snapshots: tests/fixtures/snapshot-field-paths.json holds the collapsed paths of one real day (names and
// counts only); scripts/snapshot-field-classes-report.js compares a live snapshot folder with it and rewrites it.
// Not seen here: a new field below a known block written by spread or by a computed name. The report over a real day sees it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const { CLASSES, FILE, normalizePath, eachLeaf, anchorOf, listFaults, fieldClasses, fieldClassOf } = require('../lib/snapshot-field-classes.js');
const { FIXTURE, compare } = require('../scripts/snapshot-field-classes-report.js');

let failed = 0;
const check = (name, fn) => {
  try { fn(); console.log('ok   ' + name); } catch (err) { failed++; console.log('FAIL ' + name + '\n     ' + err.message); }
};
const text = fs.readFileSync(FILE, 'utf8'), list = JSON.parse(text), fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
const byPath = new Map(list.entries.map(e => [e.path, e]));
const without = paths => [...new Set(paths.map(p => normalizePath(p, list.mapKeys)))].filter(p => !byPath.has(p));

check('the list has no formal fault: one class per path, no path twice, every entry complete', () => {
  assert.deepEqual(listFaults(text), []);
  assert.ok(list.entries.length >= 500, 'list has ' + list.entries.length + ' entries');
});
check('break once: a missing, second, unknown or repeated class is a fault', () => {
  const line = text.split('\n').find(l => l.includes('"path":"price.regularMarketPrice"')), swap = l => text.replace(line, () => l);
  assert.ok(line.includes('"class":"market"'));
  assert.match(listFaults(swap(line.replace('"class":"market",', ''))).join(), /entry with 0 classes/);
  assert.match(listFaults(swap(line.replace('"class":"market",', '"class":"market","class":"company",'))).join(), /entry with 2 classes/);
  assert.match(listFaults(swap(line.replace('"class":"market"', '"class":"other"'))).join(), /unknown class other/);
  assert.match(listFaults(swap(line + '\n' + line.replace('"market"', '"company"'))).join(), /path listed twice: price\.regularMarketPrice \(market, company\)/);
});

check('fieldClassOf gives the entry for a concrete path and throws for an unknown one', () => {
  assert.equal(fieldClassOf('annual.annualRev[3].value').class, 'company');
  assert.equal(fieldClassOf('external.revenueEstimates.+1y.avg').path, 'external.revenueEstimates.{period}.avg');
  assert.equal(fieldClassOf('external.revenueEstimates.0q.growth').class, 'company');
  assert.equal(fieldClassOf('meta.fetchedAt').class, 'technical');
  assert.equal(fieldClassOf('timeseries.revenueQ[0].financialCorrection.originalVendorRow.financialMissing.reason').class, 'company');
  assert.throws(() => fieldClassOf('metrics.newVendorFigure.value'), /no class for snapshot path "metrics\.newVendorFigure\.value"/);
  assert.throws(() => fieldClassOf('annual.newVendorSeries[0].value'), /no class/);
  assert.throws(() => fieldClassOf('meta.statementPeriods.newSeries[0].end'), /no class/);
  assert.equal(fieldClasses().byPath.size, list.entries.length);
});

const real = compare(fixture.paths, list.entries);
check('every path of the real day has a class, and the mark notInSnapshots is true both ways', () => {
  assert.ok(fixture.snapshots > 10000 && Object.keys(fixture.paths).length > 400, 'inventory too small');
  assert.deepEqual(real.unknown, []);
  assert.deepEqual(real.wrongMark, []);
});
check('the inventory holds names and counts only', () => {
  for (const [p, n] of Object.entries(fixture.paths)) {
    assert.match(p, /^(\{cell\}|[A-Za-z_]\w*)([.[\]{}\w]*)$/);
    assert.ok(Number.isInteger(n) && n > 0 && n <= fixture.snapshots, p);
  }
});
check('break once: a new path, a dropped entry and a wrong mark are found', () => {
  assert.deepEqual(compare({ ...fixture.paths, 'metrics.zzNew.value': 1 }, list.entries).unknown, ['metrics.zzNew.value']);
  assert.deepEqual(compare(fixture.paths, list.entries.filter(e => e.path !== 'meta.sector')).unknown, ['meta.sector']);
  const { 'meta.sector': gone, ...rest } = fixture.paths;
  assert.ok(gone > 0);
  assert.deepEqual(compare(rest, list.entries).wrongMark, ['meta.sector']);
});

// Paths the writers can write, from their source text and from a run of the mapper.
const BLOCK = '(meta|price|marketCap|external|insiderActivity|_quality|identifier|annual|timeseries|metrics)';
const ASSIGN = '\\s*(?:=(?![=>])|\\|\\|=|\\?\\?=)';
const known = new Set();
for (const e of list.entries) {
  const names = e.path.replace(/\[\]/g, '').split('.');
  names.forEach((_, i) => known.add(names.slice(0, i + 1).join('.')));
}
/**
 * `block.field` names a source file assigns directly (`x.meta.y =`, `meta.y =`). Whole-line comments are ignored.
 * Not seen: object literals, spreads, computed names, an alias other than `meta`.
 */
function assigned(src) {
  const code = src.split('\n').filter(l => !/^\s*(\/\/|\/\*|\*)/.test(l)).join('\n'), out = new Set();
  for (const m of code.matchAll(new RegExp('\\b\\w+\\.' + BLOCK + '\\.([A-Za-z_]\\w*)' + ASSIGN, 'g'))) out.add(m[1] + '.' + m[2]);
  for (const m of code.matchAll(new RegExp('(?<![\\w$.])meta\\.([A-Za-z_]\\w*)' + ASSIGN, 'g'))) out.add('meta.' + m[1]);
  return out;
}
const fileOf = ref => ref.replace(/:\d+$/, '');
const writers = [...new Set(list.entries.flatMap(e => e.writer.map(fileOf)))].sort();
check('every field a writer assigns has a class', () => {
  assert.ok(writers.includes('pull-yahoo.js') && writers.length >= 10, writers.join());
  assert.ok(assigned(read('pull-yahoo.js')).size > 50, 'the scan of pull-yahoo.js finds too little');
  assert.deepEqual(writers.flatMap(f => [...assigned(read(f))].filter(k => !known.has(k)).map(k => f + ' ' + k)), []);
});
check('break once: the scan sees a new assignment, not a comparison or a comment', () => {
  const src = 'canonical.meta.zzNew = 1;\nif (snap.meta.zzOther === 2) {}\n// snap.meta.zzNo = 1\nmeta.zzAlias ||= 3;';
  assert.deepEqual([...assigned(src)].filter(k => !known.has(k)), ['meta.zzNew', 'meta.zzAlias']);
});

const mapped = (() => {
  const log = console.log;
  console.log = () => {}; // pull-yahoo.js prints its FX table on load
  try {
    const snap = require('../pull-yahoo.js').mapYahooToCanonical({ summaryDetail: { marketCap: 1 }, incomeStatementHistory: { incomeStatementHistory: [
      { endDate: '2025-12-31', totalRevenue: 100, operatingIncome: 10 }, { endDate: '2024-12-31', totalRevenue: 90, operatingIncome: 8 }] } },
    { ticker: 'SYNTH' }, '2026-11-21T00:00:00Z');
    require('../scripts/opinc-source-migrate.js').migrateSnapshot(snap, { annualRev: [{ value: 100 }, { value: 90 }], annualOpInc: [{ value: 11 }, { value: 9 }] });
    return snap;
  } finally { console.log = log; }
})();
const leaves = node => { const out = []; eachLeaf(node, p => out.push(p)); return out; };
check('every path of a snapshot built by the mapper has a class', () => {
  assert.ok(leaves(mapped).length > 100, 'the mapper gave ' + leaves(mapped).length + ' paths');
  assert.deepEqual(without(leaves(mapped)), []);
  assert.deepEqual(without(leaves({ ...mapped, metrics: { ...mapped.metrics, zzNew: { value: 1 } } })), ['metrics.zzNew.value']);
});

// The hand tables copy their evidence into the snapshot, so a new key of a table row is a new path.
const cases = JSON.parse(read('configs/financial-known-cases.json')), q4 = JSON.parse(read('configs/yahoo-q4-known-cases.json'));
const sourceKeys = (rows, at) => rows.flatMap(r => (r.sources || []).flatMap(leaves)).map(k => at + '.sources[].' + k);
const tablePaths = (c, q) => [...sourceKeys([...c.cases, ...c.statementScales.flatMap(s => s.anchors || [])], '{cell}.financialCorrection'),
  ...sourceKeys(c.quarantines, 'meta.financialDataIssue'), ...sourceKeys(q.cases, '{cell}.yahooQ4Correction'),
  ...q.cases.flatMap(c => leaves(c.operands || {})).filter(Boolean).map(k => '{cell}.yahooQ4Correction.operands.' + k)];
check('every evidence key of the hand tables has a class', () => {
  assert.ok(tablePaths(cases, q4).length > 100);
  assert.deepEqual(without(tablePaths(cases, q4)), []);
  assert.deepEqual(without(tablePaths({ ...cases, quarantines: [{ sources: [{ zzNew: 1 }] }] }, q4)), ['meta.financialDataIssue.sources[].zzNew']);
});

// Writers and readers: the speaking name of the path must still stand in every file the entry names.
const word = (src, name) => new RegExp('(?<![\\w$])' + name.replace(/\$/g, '\\$') + '(?![\\w$])').test(src);
const cache = new Map(), source = f => { if (!cache.has(f)) cache.set(f, fs.existsSync(path.join(ROOT, f)) ? read(f) : ''); return cache.get(f); };
function stale(entries, src = source) {
  const out = [];
  for (const e of entries) {
    const name = anchorOf(e), dead = refs => refs.filter(r => !word(src(fileOf(r)), name));
    const w = dead(e.writer), r = dead(e.readers);
    if (w.length === e.writer.length) out.push(`${e.path}: nobody writes "${name}" any more (${w.join(', ')})`);
    else if (w.length) out.push(`${e.path}: no longer written in ${w.join(', ')}`);
    if (r.length) out.push(`${e.path}: no longer read in ${r.join(', ')}`);
  }
  return out;
}
check('every named writer and reader still names the field', () => {
  for (const e of list.entries) for (const r of [...e.writer, ...e.readers]) assert.match(r, /^[\w./-]+\.js:\d+$/, e.path);
  assert.deepEqual(stale(list.entries), []);
});
check('break once: an entry whose writer or reader is gone is reported', () => {
  const cut = (file, name) => f => f === file ? source(f).replace(new RegExp('\\b' + name + '\\b', 'g'), 'x') : source(f);
  assert.match(stale([byPath.get('meta._ccyMissingCompletely')], cut('pull-yahoo.js', '_ccyMissingCompletely')).join('\n'), /nobody writes "_ccyMissingCompletely" any more/);
  assert.match(stale([byPath.get('metrics.beta.value')], cut('src/scoring/lamps.js', 'beta')).join('\n'), /no longer read in src\/scoring\/lamps\.js/);
  assert.match(stale([{ path: 'meta.zzGone', writer: ['pull-yahoo.js:1'], readers: [] }]).join(), /nobody writes "zzGone"/);
});
check('dynamic readers named by an entry are described', () => {
  const ids = new Set(list.dynamicReaders.map(d => d.id));
  for (const d of list.dynamicReaders) for (const r of d.where) assert.ok(source(fileOf(r)), r);
  assert.deepEqual(list.entries.flatMap(e => e.dynamic || []).filter(d => !ids.has(d)), []);
});

check('side stores: one class each, and the named programs still name the file', () => {
  assert.equal(new Set(list.sideStores.map(s => s.file)).size, list.sideStores.length);
  for (const s of list.sideStores) {
    assert.ok(CLASSES.includes(s.class) && s.content && s.origin, s.file);
    const name = s.anchor || s.file.replace(/\/$/, '').split('/').pop();
    for (const f of [...s.writer, ...s.readers]) assert.ok(source(f).includes(name) || source(f).includes(name.replace(/\.json$/, '')), `${s.file}: ${f} does not name ${name}`);
  }
});
check('every committed store of external-data stands in the table', () => {
  const files = list.sideStores.map(s => s.file);
  const tracked = require('node:child_process').execFileSync('git', ['ls-files', '-z', 'external-data'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
  assert.ok(tracked.length > 20, 'git names ' + tracked.length + ' files');
  const missing = tracked.filter(f => !files.some(s => s === f || (s.endsWith('/') && f.startsWith(s))));
  // The one store a guard keeps out of configs/ (tests/cn-printed-shadow-guard.test.js) has its class in the document.
  const outside = 'external-data/exchange-quarters/cn-printed.json';
  assert.deepEqual(missing, [outside]);
  assert.match(source('docs/w17/s0a-feldliste.md'), new RegExp('^\\| `' + outside.replace(/\./g, '\\.') + '` \\| (' + CLASSES.join('|') + ') \\|', 'm'));
  assert.doesNotMatch(source('configs/snapshot-field-classes.json'), /cn-printed|cnPrinted|-printed\.json/);
});

const count = CLASSES.map(c => c + ' ' + list.entries.filter(e => e.class === c).length).join(', ');
console.log(`${list.entries.length} paths: ${count}; ${real.unseen.length} of them in no snapshot of ${fixture.day}`);
if (failed) { console.log(failed + ' check(s) failed'); process.exit(1); }
