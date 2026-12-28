'use strict';

// Run standalone: node tests/snapshot-field-classes.test.js (exit 0 green, 1 red).
// Guard of the class list of all snapshot fields (W17 step s0a, configs/snapshot-field-classes.json).
// Red for: a path without a class, a path with two classes, an entry nobody writes or reads any more.
// Runs without snapshots: tests/fixtures/snapshot-field-paths.json holds the collapsed paths of one real day (names and
// counts only); scripts/snapshot-field-classes-report.js compares a live snapshot folder with it and rewrites it.
// The mapper, the class sum and the carrier of a too small firm are run once with made-up answers, so a new field there is
// seen without a real day. Blind here: a field that only an answer this test does not know brings out, a name computed at
// run time, a whole block copied from the vendor, and a program that writes snapshots under other variable names. The
// report over a real day sees those, but no workflow calls it yet (docs/w17/s0a-feldliste.md, "Checking a new day").
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const { CLASSES, FILE, normalizePath, eachLeaf, anchorOf, listFaults, fieldClasses, fieldClassOf, sideStoreList } = require('../lib/snapshot-field-classes.js');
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

// A fixed short list beside the class list: whoever moves one of these out of `company` has to change this line too.
const CORE = ['annual.annualRev[].value', 'timeseries.revenueQ[].value', 'metrics.revenueTTM.value', 'metrics.revenueGrowthYoY.value', 'annual.annualGP[].value', 'timeseries.grossProfitQ[].value', 'metrics.grossMargin.value',
  'annual.annualOpInc[].value', 'timeseries.opIncQ[].value', 'metrics.operatingMargin.value', 'annual.annualNetIncome[].value', 'timeseries.netIncomeQ[].value', 'annual.annualOCF[].value', 'annual.annualFCF[].value', 'annual.annualCapex[]',
  'metrics.fcfMarginTTM.value', 'annual.annualShares[]', 'meta.sharesOutstanding', 'meta.impliedSharesOutstanding', 'marketCap.value', 'metrics.pe.value', 'metrics.priceSales.value', 'annual.annualBalance[].totalDebt', 'annual.annualBalance[].totalEquity'];
const notCompany = of => CORE.filter(p => of.get(p)?.class !== 'company');
check('the core figures are company, whatever else changes in the list', () => {
  assert.deepEqual(notCompany(byPath), []);
  assert.deepEqual(notCompany(new Map([...byPath, ['metrics.pe.value', { class: 'market' }]])), ['metrics.pe.value']);
});
check('a time that stands only beside a company figure is company, the time of an estimate is technical', () => {
  const EST = ['forwardPE', 'numberOfAnalystOpinions', 'recommendationKey', 'recommendationMean', 'targetMeanPrice', 'targetMedianPrice'];
  for (const e of list.entries) {
    const m = /^metrics\.(\w+)\.asOf$/.exec(e.path);
    if (m) assert.equal(e.class, EST.includes(m[1]) ? 'technical' : 'company', e.path);
    else if (e.path.endsWith('].fetchedAt') || e.path === 'marketCap.classSum.fetchedAt' || e.path === '_ftsPartial') assert.equal(e.class, 'company', e.path);
  }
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
 * Names a source file assigns directly (`x.meta.y =`, `meta.y =`, `canonical.y =`). Whole-line comments are ignored.
 * Not seen: object literals, spreads, computed names, an alias other than `meta`.
 */
function assigned(src) {
  const code = src.split('\n').filter(l => !/^\s*(\/\/|\/\*|\*)/.test(l)).join('\n'), out = new Set();
  for (const m of code.matchAll(new RegExp('\\b\\w+\\.' + BLOCK + '\\.([A-Za-z_]\\w*)' + ASSIGN, 'g'))) out.add(m[1] + '.' + m[2]);
  for (const m of code.matchAll(new RegExp('(?<![\\w$.])meta\\.([A-Za-z_]\\w*)' + ASSIGN, 'g'))) out.add('meta.' + m[1]);
  for (const m of code.matchAll(new RegExp('(?<![\\w$.])(?:canonical|existing|snap|snapshot)\\.([A-Za-z_]\\w*)' + ASSIGN, 'g'))) out.add(m[1]);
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
  const src = 'canonical.meta.zzNew = 1;\nif (snap.meta.zzOther === 2) {}\n// snap.meta.zzNo = 1\nmeta.zzAlias ||= 3;\ncanonical.zzTop = 4;\nother.zzNo = 5;';
  assert.deepEqual([...assigned(src)].filter(k => !known.has(k)), ['meta.zzNew', 'meta.zzAlias', 'zzTop']);
});

const pull = (() => { const log = console.log; console.log = () => {}; try { return require('../pull-yahoo.js'); } finally { console.log = log; } })(); // it prints its FX table on load
const NOW = '2026-11-21T00:00:00Z', quietly = fn => { const { log, warn } = console; console.log = console.warn = () => {}; try { return fn(); } finally { Object.assign(console, { log, warn }); } };
const YEARS = { incomeStatementHistory: { incomeStatementHistory: [{ endDate: '2025-12-31', totalRevenue: 100, operatingIncome: 10 }, { endDate: '2024-12-31', totalRevenue: 90, operatingIncome: 8 }] } };
const map = (answer, ticker = 'SYNTH') => quietly(() => pull.mapYahooToCanonical({ summaryDetail: { marketCap: 1 }, ...YEARS, ...answer }, { ticker }, NOW));
const mapped = map({});
quietly(() => require('../scripts/opinc-source-migrate.js').migrateSnapshot(mapped, { annualRev: [{ value: 100 }, { value: 90 }], annualOpInc: [{ value: 11 }, { value: 9 }] }));
// One full made-up answer: estimates, revisions, earnings history, insider trades, price time.
const FULL = { price: { regularMarketPrice: 5, regularMarketTime: '2026-11-20T21:00:00Z', currency: 'USD', exchangeName: 'NYSE', longName: 'Synthetic' },
  financialData: { financialCurrency: 'USD', totalRevenue: 100, grossMargins: 0.4, operatingMargins: 0.1, targetMeanPrice: 6, targetMedianPrice: 6, numberOfAnalystOpinions: 3, recommendationMean: 2, recommendationKey: 'buy', freeCashflow: 5 },
  earningsTrend: { trend: [{ period: '0q', epsRevisions: { upLast7days: 1, downLast30days: 1 }, revenueEstimate: { avg: 110, growth: 0.1, numberOfAnalysts: 3 } }] },
  earningsHistory: { history: [{ period: '-1q', quarter: '2026-09-30', epsActual: 1, epsEstimate: 0.9, epsDifference: 0.1, surprisePercent: 0.11 }] },
  insiderTransactions: { transactions: [{ startDate: '2026-11-01', transactionText: 'Purchase at price 5.00 per share.', shares: 10, value: 50, filerName: 'A' }, { startDate: '2026-11-02', transactionText: 'Purchase at price 5.00 per share.', shares: 10, value: 50, filerName: 'B' }] } };
const full = map(FULL);
// Two answers for a firm of the currency hand table: a missing and a contradicting currency bring out the conditional marks.
const ccyRow = Object.keys(JSON.parse(read('configs/reporting-currency-hand-table.json'))).find(k => !k.startsWith('_')).replace(/^row:/, '');
const marked = [{ price: { currency: 'USD' } }, { price: { currency: 'USD' }, financialData: { financialCurrency: 'JPY' } }].map(a => map(a, ccyRow));
// The class sum of a real hand-table row over made-up closes, written into two bare snapshots.
const summed = (() => {
  const cs = require('../lib/mcap-class-sum.js'), entry = cs.loadClassSumEntries()[0], closes = [{ date: '2026-11-20', close: 2 }], market = {};
  for (const c of entry.classes) { market[c.ticker] = { currency: c.currency, closes, error: null }; if (c.currency !== 'USD') market[cs.fxSymbol(c.currency)] = { currency: 'USD', closes, error: null }; }
  const snaps = Object.fromEntries(entry.classes.map(c => [c.ticker, map({ price: { ...FULL.price, currency: c.currency } }, c.ticker)]));
  const { written } = quietly(() => cs.writeFirm(snaps, entry, cs.computeClassSum(entry, market, {}, '2026-11-21'), NOW));
  assert.ok(written.length, 'the class sum wrote nothing');
  return Object.values(snaps);
})();
// The carrier of a firm under the size floor. Its writer is not exported, so its own source text is run with a file writer that keeps the text.
const carrierOf = src => {
  const from = src.indexOf('function writeFloorExitCarrier('), body = src.slice(from, src.indexOf('\n}\n', from) + 2), out = [], { quoteStamp, floorExitFault } = require('../lib/size-exits.js');
  assert.ok(from > 0 && body.length > 300, 'writeFloorExitCarrier not found');
  new Function('process', '_fxFactorFor', 'quoteStamp', 'floorExitFault', '_log', 'writeFileAtomic', 'path', 'safeSnapshotFilename', body + '\nwriteFloorExitCarrier("", { ticker: "SYNTH" }, { value: 5, source: "yahoo_quote", confidence: 1 }, 10, "' + NOW + '", { currency: "USD", rawValue: 5, time: "2026-11-20T21:00:00Z" });')(
    { env: { MISSING_CAP_CARRIER: '1' } }, pull._fxFactorFor, quoteStamp, floorExitFault, (l, m) => assert.fail(m), (f, s) => out.push(JSON.parse(s)), path, t => t);
  assert.equal(out.length, 1);
  return out[0];
};
/** Keys the mapper adds only under a condition (`...(x ? { key: … } : {})`). */
const conditional = src => [...src.matchAll(/\.\.\.\([^\n?]{1,200}\?\s*\{\s*([A-Za-z_]\w*)/g)].map(m => m[1]);
const leaves = node => { const out = []; eachLeaf(node, p => out.push(p)); return out; };
check('a full answer, the currency marks, the class sum and the size carrier bring no unknown path', () => {
  for (const [name, snaps, must] of [['full answer', [full], ['external.revenueEstimates.0q.avg', 'external.earningsHistory[].epsActual', 'external.estimateRevisions.0q.upLast7Days', 'marketCap.regularMarketTime', 'insiderActivity.buyCount90d', 'metrics.targetMeanPrice.value']],
    ['currency marks', marked, ['meta.reportingCurrencySource', 'meta._reportingCcyHandTableConflict']], ['class sum', summed, ['marketCap.classSum.legs[].shares', 'marketCap.classSum.fetchedAt', 'marketCap.yahooValue']],
    ['size carrier', [carrierOf(read('pull-yahoo.js'))], ['marketCap.usdOrigin.factor', 'marketCap.belowFloor']]]) {
    const got = snaps.flatMap(leaves);
    for (const p of must) assert.ok(got.some(g => g === p || g.startsWith(p)), `${name}: ${p} did not come out, so this check looks at nothing`);
    assert.deepEqual(without(got), [], name);
  }
  const last = new Set(list.entries.flatMap(e => e.path.replace(/\[\]/g, '').split('.'))), local = ['quarterReload', '_revenueFill']; // a result line of the run and a note inside the fetch bundle, no snapshot fields
  assert.ok(conditional(read('pull-yahoo.js')).length >= 3);
  assert.deepEqual(conditional(read('pull-yahoo.js')).filter(k => !last.has(k) && !local.includes(k)), []);
});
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
// All data files git knows, in every folder, and everything .gitignore keeps out: each is a store with a class or named in
// `otherFiles` with the reason why it is none. Not seen: a file a program writes outside the repository.
const DATA = /\.(?:jsonl?|ndjson|csv|tsv|txt|gz|html|sqlite|db)$/, OUTSIDE = 'external-data/exchange-quarters/cn-printed.json';
const covers = (name, f) => name === f || (name.endsWith('/') && f.startsWith(name));
const uncovered = (files, names) => files.filter(f => !names.some(n => covers(n, f)));
check('every data file and every ignored place of the repository is a side store or named as none', () => {
  const names = [...list.sideStores, ...list.otherFiles].map(s => s.file), git = args => require('node:child_process').execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  const tracked = git(['ls-files', '-z']).split('\0').filter(f => DATA.test(f) && !/^(?:tests|docs|\.github|\.claude)\//.test(f));
  assert.ok(tracked.length > 1000 && tracked.some(f => f.startsWith('data-health/')), 'git names ' + tracked.length + ' data files');
  // The one store a guard keeps out of configs/ (tests/cn-printed-shadow-guard.test.js) has its class in the document.
  assert.deepEqual(uncovered(tracked, names), [OUTSIDE]);
  const ignored = read('.gitignore').split(/\r?\n/).filter(l => l && !/^[#!]/.test(l) && !/\.(?:js|log|tmp|tmp\.\*|key|lock|env)$|^\.(?:DS_Store|env)|^\*|\*\.js|^\.claude\//.test(l)).map(l => l.replace(/^\/(?=reports)/, '').replace(/\*\.json$/, ''));
  assert.ok(ignored.includes('fundamentals-cache/') && ignored.includes('outputs/'));
  assert.deepEqual(uncovered(ignored, names), []);
  // break once
  assert.deepEqual(uncovered(['data-health/value-open-items.json', 'data-health/zz-new.json', 'zz-cache/'], names), ['data-health/zz-new.json', 'zz-cache/']);
  assert.deepEqual(uncovered(['data-health/value-open-items.json'], names.filter(n => n !== 'data-health/value-open-items.json')), ['data-health/value-open-items.json']);
  assert.equal(new Set(names).size, names.length, 'a file is named twice');
  for (const o of list.otherFiles) assert.ok(o.why, o.file);
});
check('the store the list may not name is announced to every caller and stands in the document', () => {
  assert.deepEqual(sideStoreList().filter(s => !s.file).map(s => [s.class, s.where]), [['company', 'docs/w17/s0a-feldliste.md']]);
  assert.equal(sideStoreList().length, list.sideStores.length + 1);
  assert.match(source('docs/w17/s0a-feldliste.md'), new RegExp('^\\| `' + OUTSIDE.replace(/\./g, '\\.') + '` \\| (' + CLASSES.join('|') + ') \\|', 'm'));
  assert.doesNotMatch(source('configs/snapshot-field-classes.json'), /cn-printed|cnPrinted|-printed\.json/);
});

const count = CLASSES.map(c => c + ' ' + list.entries.filter(e => e.class === c).length).join(', ');
console.log(`${list.entries.length} paths: ${count}; ${real.unseen.length} of them in no snapshot of ${fixture.day}`);
if (failed) { console.log(failed + ' check(s) failed'); process.exit(1); }
