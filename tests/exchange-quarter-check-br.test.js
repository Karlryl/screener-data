'use strict';
// tests/exchange-quarter-check-br.test.js — standalone runner (node tests/exchange-quarter-check-br.test.js, exit 0/1).
// W7 (04.12.2026): Brazil (CVM ITR/DFP, external-data/exchange-quarters/br.json) in the exchange step of
// lib/exchange-quarter-check.js. Real data only (tests/fixtures/exchange-quarter-check-br.json, "about"): WEG S.A. lacks the
// 2025-09-30 quarter at the vendor; the CVM store fills it in mode fill-only when every guard holds. Break-once targets
// memory-only module copies; the live files are hashed before and after.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { Module, createRequire } = require('node:module');
const X = require('../lib/exchange-quarter-check.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const F = require('./fixtures/exchange-quarter-check-br.json');

const ROOT = path.resolve(__dirname, '..');
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex');
const LIVE = ['configs/exchange-quarter-policy.json', 'lib/exchange-quarter-check.js', 'external-data/exchange-quarters/br.json'];
const liveBefore = LIVE.map(sha);
const clone = x => structuredClone(x);
const v = r => typeof r === 'number' ? r : r?.value;
let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.error('FAIL   ' + name + '\n       ' + (e && e.stack || e)); }
}
const WEG = F.store.tickers['WEGE3.SA'].cnpj;
// The fixture was cut before a BR pass listed the companies it read in full (Codex R-pr167 round 2 P2-2); its one pass
// read WEG (every WEG document of the fixture is confirmed by it), so the list is added here, not in the real-data cut.
for (const x of Object.values(F.store.sources)) { assert.ok(!('read' in x), 'fixture precondition'); x.read = [WEG]; }
const ctxOf = (br = F.store) => ({ stores: { cn: null, tw: null, br, warnings: [] },
  baseline: { date: F.baseline.date, rows: new Map(Object.entries(F.baseline.rows)), warnings: [] } });
// The step reads the snapshot after the hand tables, as prepareSnapshot hands it over (pull view, step off).
const base = () => X.applyExchangeCheck(prepareSnapshot(X.stripOwn(clone(F.snapshot)), { atPull: true }), { mode: 'off' }).snapshot;
const run = (s, ctx = ctxOf(), mode = 'fill-only', Xm = X) => Xm.applyExchangeCheck(s, { mode, context: ctx });
const store = edit => { const s = clone(F.store); edit(s.companies[WEG], s); return s; };
const Q3_2025 = 10271522000;   // CVM ITR 2025-09-30, DRE 3.01, 01.07.-30.09.2025, 10,271,522 thousand BRL as filed
function moduleCopy(relative, transform) {
  const file = path.join(ROOT, relative), m = new Module(file, module), real = createRequire(file);
  m.filename = file; m.paths = module.paths; m.require = id => real(id);
  m._compile(transform(fs.readFileSync(file, 'utf8')), file);
  return m.exports;
}
function replaceLine(source, oldLine, newLine) {
  const lines = source.split(/\r?\n/);
  assert.equal(lines.filter(l => l === oldLine).length, 1, 'Exact whole-line mutation anchor: ' + oldLine);
  return lines.map(l => l === oldLine ? newLine : l).join('\n');
}
const mutant = (oldLine, newLine) => moduleCopy('lib/exchange-quarter-check.js', s => replaceLine(s, oldLine, newLine));

// ── The fill ─────────────────────────────────────────────────────────────────
function assertFilled(out) {
  const s = out.snapshot, ends = s.timeseries.revenueQEnds, k = ends.indexOf('2025-09-30');
  assert.equal(out.result.category, 'would-fill');
  assert.ok(k > 0, 'the quarter is inserted behind the newer ones');
  const cell = s.timeseries.revenueQ[k];
  assert.equal(cell.exchangeFill.nativeValue, Q3_2025);
  assert.equal(cell.exchangeFill.nativeCurrency, 'BRL');
  // T1: the snapshot carries USD at the pull's one rate; the fill is the BRL figure times that same rate
  assert.equal(s.meta.reportingCurrencyOriginal, 'BRL');
  assert.equal(v(cell), Q3_2025 * s.meta.fxRateApplied);
  assert.equal(cell.exchangeFill.derivation, 'filed-quarter');
  assert.deepEqual(cell.exchangeFill.operands.map(o => o.document), ['ITR 2025-09-30', 'ITR 2026-09-30']);
  assert.match(cell.exchangeFill.reason, /^Umsatz 3\. Quartal 2025 fehlte beim Datenanbieter und stammt aus dem Quartalsbericht bei der Börsenaufsicht \(CVM, veröffentlicht 22\.10\.2025\)\.$/);
  return s;
}

test('WEG: the empty 2025-09-30 vendor quarter gets the filed CVM quarter (BRL x the pull rate), growth moves onto it', () => {
  const before = base();
  assert.ok(!before.timeseries.revenueQEnds.includes('2025-09-30'), 'precondition: the vendor lacks the quarter');
  const legBefore = revGrowthLeg(before);
  const after = assertFilled(run(before));
  const leg = revGrowthLeg(after);
  assert.equal(leg.basis, 'quarter');
  assert.deepEqual([leg.sourcePeriodEnd, leg.sourcePriorPeriodEnd], ['2026-09-30', '2025-09-30']);
  assert.notDeepEqual([legBefore.sourcePeriodEnd, legBefore.sourcePriorPeriodEnd], ['2026-09-30', '2025-09-30']);
  // the same through the committed path: prepareSnapshot with the committed mode (fill-only) and this context
  assert.equal(X.policy.mode, 'fill-only');
  assert.equal(X.stripOwn(after).timeseries.revenueQEnds.includes('2025-09-30'), false, 'stripOwn restores the vendor axis');
});

test('mode shadow and off change nothing', () => {
  const s = base(), json = JSON.stringify(s);
  assert.equal(run(s, ctxOf(), 'shadow').snapshot, s);
  assert.equal(run(s, ctxOf(), 'off').snapshot, s);
  assert.equal(JSON.stringify(s), json);
});

// ── Fail closed: every missing or mismatched piece leaves the vendor cell as it was ────────────────────────────
function assertUnchanged(ctx, blocked, category = 'agree') {
  const s = base(), json = JSON.stringify(s), out = run(s, ctx);
  assert.equal(out.result.category, category);
  if (blocked) assert.equal(out.result.fill?.blocked, blocked);
  assert.equal(out.snapshot, s, 'the identical object: no cell written, no 0');
  assert.equal(JSON.stringify(s), json);
}

test('fail closed: no comparative of the next-year Q3 filing (store before W7) -> november-not-confirmed', () => {
  assertUnchanged(ctxOf(store(c => { delete c.comparatives; })), 'november-not-confirmed');
});
// Codex R-pr167 round 2 (P2-1): before the next-year Q3 filing exists (vendor and store end at Q2 2026), the November
// rule cannot be checked; for Brazil that is a block, never a fill on the other guards alone.
const beforeQ3Filing = () => {
  const s = base(), ts = s.timeseries, k = ts.revenueQEnds.indexOf('2026-09-30');
  assert.ok(k >= 0, 'precondition: the vendor carries Q3 2026');
  const revenueAxis = [...ts.revenueQEnds];
  for (const key of Object.keys(ts)) {
    if (!/Q$/.test(key) || !Array.isArray(ts[key])) continue;
    const ends = ts[key + 'Ends'] || (['opIncQ', 'grossProfitQ', 'netIncomeQ'].includes(key) ? revenueAxis : null);
    const i = ends ? ends.indexOf('2026-09-30') : -1;
    if (i < 0) continue;
    ts[key] = ts[key].filter((_, j) => j !== i);
    if (ts[key + 'Ends']) ts[key + 'Ends'] = ts[key + 'Ends'].filter((_, j) => j !== i);
  }
  ts.revenueQEnds = ts.revenueQEnds.filter(e => e !== '2026-09-30');
  for (const [key, list] of Object.entries(s.meta.statementPeriods || {})) {
    if (Array.isArray(list)) s.meta.statementPeriods[key] = list.filter(p => p?.end !== '2026-09-30');
  }
  return s;
};
const noQ3Filing = () => ctxOf(store(c => { delete c.docs['ITR 2026-09-30']; delete c.comparatives; }));
test('Codex R-pr167 round 2 P2-1: without the next-year Q3 filing -> november-no-filing, nothing written', () => {
  const s = beforeQ3Filing(), json = JSON.stringify(s), out = run(s, noQ3Filing());
  assert.equal(out.result.fill?.blocked, 'november-no-filing');
  assert.equal(out.snapshot, s, 'the identical object: no cell written');
  assert.equal(JSON.stringify(s), json);
});

test('fail closed: the next-year filing prints a restated quarter (+1 %) -> november-restated', () => {
  assertUnchanged(ctxOf(store(c => { c.comparatives['ITR 2026-09-30'].at(-1).values['3.01 2025-07-01'] *= 1.01; })), 'november-restated');
});
test('fail closed: a second observation of the comparative is a restatement signal -> november-restated', () => {
  assertUnchanged(ctxOf(store(c => { const l = c.comparatives['ITR 2026-09-30']; l.push(clone(l.at(-1))); })), 'november-restated');
});
test('Codex R-pr167 P2-1: two CVM filings must print the same number; 5 M BRL (below the 0.1 % vendor tolerance) -> november-restated', () => {
  assertUnchanged(ctxOf(store(c => { c.comparatives['ITR 2026-09-30'].at(-1).values['3.01 2025-07-01'] += 5e6; })), 'november-restated');
});
test('Codex R-pr167 P2-2: a comparative from another filing than the stored one (version, receipt or document id) -> november-other-filing', () => {
  assertUnchanged(ctxOf(store(c => { c.docs['ITR 2026-09-30'].at(-1).version += 1; })), 'november-other-filing');
  assertUnchanged(ctxOf(store(c => { c.docs['ITR 2026-09-30'].at(-1).received = '2026-12-01'; })), 'november-other-filing');
  assertUnchanged(ctxOf(store(c => { c.docs['ITR 2026-09-30'].at(-1).idDoc = '1'; })), 'november-other-filing');
});
test('fail closed: comparative on another basis (individual vs consolidated) -> november-not-confirmed', () => {
  assertUnchanged(ctxOf(store(c => { c.comparatives['ITR 2026-09-30'].at(-1).basis = 'ind'; })), 'november-not-confirmed');
});
test('period alignment: a vendor quarter the store does not hold -> store-period-missing', () => {
  assertUnchanged(ctxOf(store(c => { delete c.docs['ITR 2026-06-30']; })), 'store-period-missing', 'unchecked');
});
test('period alignment: a neighbour quarter off by 1 % -> neighbour-disagrees (never a fill next to a wrong series)', () => {
  // ITR 2026-03-31 own three-month 3.01 row +1 %: the vendor's 2026-03-31 no longer matches the filing
  const s = store(c => { const o = c.docs['ITR 2026-03-31'].at(-1); o.values['3.01 2026-01-01'] *= 1.01; });
  const out = run(base(), ctxOf(s));
  assert.notEqual(out.result.category, 'would-fill');
  assert.equal(out.snapshot.timeseries.revenueQEnds.includes('2025-09-30'), false);
});
test('a filed gap (placeholder) is never a value: the quarter stays empty, never 0', () => {
  const s = store(c => { const o = c.docs['ITR 2025-09-30'].at(-1); delete o.values['3.01 2025-07-01']; delete o.values['3.01 2025-01-01']; });
  const out = run(base(), ctxOf(s));
  assert.notEqual(out.result.category, 'would-fill');
  assert.ok(!out.snapshot.timeseries.revenueQ.some(r => v(r) === 0));
});
test('a restatement signal on any document (two observations) blocks the fill', () => {
  assertUnchanged(ctxOf(store(c => { const l = c.docs['ITR 2025-06-30']; l.push(clone(l.at(-1))); })), 'restatement-signal');
});
test('no ticker map entry, a financial DRE scheme, a missing or malformed br.json: unchecked, nothing written', () => {
  const noMap = store((c, s) => { s.tickers = {}; });
  let r = run(base(), ctxOf(noMap)).result; assert.equal(r.why, 'no-store-entry');
  const fin = store(c => { c.docs['ITR 2026-09-30'].at(-1).revenueLabel = 'Receitas de Intermediação Financeira'; });
  r = run(base(), ctxOf(fin)).result; assert.equal(r.why, 'bank-insurer');
  r = run(base(), ctxOf(null)).result; assert.equal(r.why, 'store-missing');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xq-br-load-'));
  let stores = X.loadStores(dir);
  assert.equal(stores.br, null);
  assert.ok(stores.warnings.some(w => /br\.json unreadable .*every BR row unchecked/.test(w)));
  fs.writeFileSync(path.join(dir, 'br.json'), JSON.stringify({ ...F.store, unit: 1000 }));   // a scale the reader does not know
  stores = X.loadStores(dir);
  assert.equal(stores.br, null, 'a store in another unit is not read (T1)');
  fs.writeFileSync(path.join(dir, 'br.json'), JSON.stringify(F.store));
  assert.equal(X.loadStores(dir).br.market, 'BR');
});
test('store age: no season limit for Brazil (weekly CVM files), the general limit still holds', () => {
  const at = Date.parse(base().meta.fetchedAt);
  const aged = days => store((c, s) => { for (const x of Object.values(s.sources)) x.fetchedAt = new Date(at - days * 864e5).toISOString(); });
  const inSeason = d => { const s = base(); s.meta = { ...s.meta, fetchedAt: '2026-11-02T06:00:00.000Z' }; return run(s, ctxOf(store((c, st) => {
    for (const x of Object.values(st.sources)) x.fetchedAt = new Date(Date.parse('2026-11-02T06:00:00.000Z') - d * 864e5).toISOString(); }))).result; };
  assert.notEqual(inSeason(5).why, 'store-old', 'five days in season: checked (China/Taiwan would be store-old)');
  assert.equal(inSeason(9).why, 'store-old');
  assert.equal(run(base(), ctxOf(aged(9))).result.why, 'store-old');
  assert.equal(run(base(), ctxOf(aged(7))).result.category, 'would-fill');
});

// Codex R-pr167 round 2 (P2-2): a pass vouches only for the companies it read in full.
const at0 = () => Date.parse(base().meta.fetchedAt);
const twoPasses = (readOld, readNew, oldDays = 9) => store((c, s) => {
  const [k, x] = Object.entries(s.sources)[0];
  x.fetchedAt = new Date(at0() - oldDays * 864e5).toISOString(); x.read = readOld;
  s.sources['br-newer'] = { ...clone(x), fetchedAt: new Date(at0() - 1 * 864e5).toISOString(), read: readNew };
});
test('P2-2: a newer pass that did not read WEG in full leaves WEG store-old; one that did makes it fresh', () => {
  assert.equal(run(base(), ctxOf(twoPasses([WEG], ['00.000.000/0001-00']))).result.why, 'store-old');
  assert.equal(run(base(), ctxOf(twoPasses([WEG], [WEG]))).result.category, 'would-fill');
});
test('P2-2: a store written before the read list (no pass lists any company) is store-old for every company', () => {
  const s = base(), json = JSON.stringify(s), out = run(s, ctxOf(store((c, st) => { for (const x of Object.values(st.sources)) delete x.read; })));
  assert.equal(out.result.why, 'store-old');
  assert.equal(out.snapshot, s); assert.equal(JSON.stringify(s), json);
});
test('break once: with the market age as company age (before round 2) a pass that skipped WEG would make it fresh', () => {
  const M = mutant("  if (store.market === 'BR') {", "  if (store.market === 'BR' && (at - newest) / 864e5 <= limit) return false;\n  if (store.market === 'BR') {");
  const ctx = ctxOf(twoPasses([WEG], ['00.000.000/0001-00']));
  assert.equal(run(base(), ctx, 'fill-only', M).result.category, 'would-fill', 'mutant fills');
  assert.equal(run(base(), ctx).result.why, 'store-old', 'real module: unchecked');
});

test('S1 (withholdThenFill) never reaches a Brazilian company: an off 2025-06-30 vendor cell stays a plain withhold', () => {
  // Combined #147 + #167: the S1 path asks for the CNINFO/MOPS printed proof, which a CVM series does not have.
  const s = base(), k = s.timeseries.revenueQEnds.indexOf('2025-06-30');
  assert.ok(k >= 0, 'fixture carries the 2025-06-30 vendor quarter');
  const c = s.timeseries.revenueQ[k];
  if (typeof c === 'number') s.timeseries.revenueQ[k] = c * 1.05; else c.value *= 1.05;
  const out = run(s);
  assert.equal(out.result.category, 'would-withhold');
  assert.deepEqual(out.result.withhold.map(w => w.period), ['2025-06-30']);
  assert.equal(out.result.fill, null);
  assert.equal(out.result.withholdThenFillBlocked, undefined);
});

// ── Break once (memory copies only) ──────────────────────────────────────────
test('break once: without the Brazil November rule a restated comparative would fill (the guard is what stops it)', () => {
  const M = mutant("    if (res.market === 'BR') {", "    if (false) {");
  const restated = ctxOf(store(c => { c.comparatives['ITR 2026-09-30'].at(-1).values['3.01 2025-07-01'] *= 1.01; }));
  assert.equal(run(base(), restated, 'fill-only', M).result.category, 'would-fill', 'mutant fills');
  assert.equal(run(base(), restated).result.fill.blocked, 'november-restated', 'real module blocks');
});
test('break once: with the 0.1 % vendor tolerance between two CVM filings a 5 M BRL restatement would fill', () => {
  const M = mutant("      if (list.length > 1 || v !== xq[P]) return block('november-restated');",
    "      if (list.length > 1 || !agree(v, xq[P])) return block('november-restated');");
  const off = ctxOf(store(c => { c.comparatives['ITR 2026-09-30'].at(-1).values['3.01 2025-07-01'] += 5e6; }));
  assert.equal(run(base(), off, 'fill-only', M).result.category, 'would-fill', 'mutant fills');
  assert.equal(run(base(), off).result.fill.blocked, 'november-restated', 'real module blocks');
});
test('break once: without the filing binding a comparative of an older version would confirm the stored newer one', () => {
  const M = mutant("      if (c.idDoc !== doc.idDoc || c.version !== doc.version || c.received !== doc.received || c.basis !== doc.basis) return block('november-other-filing');", '');
  const other = ctxOf(store(c => { c.docs['ITR 2026-09-30'].at(-1).version += 1; }));
  assert.equal(run(base(), other, 'fill-only', M).result.category, 'would-fill', 'mutant fills');
  assert.equal(run(base(), other).result.fill.blocked, 'november-other-filing', 'real module blocks');
});
test('break once: a scale slip in the reader (value / 1000) turns the fill test red and writes nothing', () => {
  const M = mutant("  const quarters = Object.fromEntries(Object.entries(single).map(([p, f]) => [p, finite(f.rev?.value) ? f.rev.value : null]));",
    "  const quarters = Object.fromEntries(Object.entries(single).map(([p, f]) => [p, finite(f.rev?.value) ? f.rev.value / 1000 : null]));");
  const out = run(base(), ctxOf(), 'fill-only', M);
  assert.throws(() => assertFilled(out), 'the fill test goes red on the mutant');
  assert.equal(out.snapshot.timeseries.revenueQEnds.includes('2025-09-30'), false, 'the neighbour check stops it: no cell written');
});
test('break once: without the store-age rule an 9-day-old store would fill', () => {
  // round 2: Brazil's age is the age of the newest pass that read the company in full
  const M = mutant("    return !finite(read) || (at - read) / 864e5 > limit ? 'store-old' : false;", "    return !finite(read) ? 'store-old' : false;");
  const at = Date.parse(base().meta.fetchedAt);
  const old = ctxOf(store((c, s) => { for (const x of Object.values(s.sources)) x.fetchedAt = new Date(at - 9 * 864e5).toISOString(); }));
  assert.equal(run(base(), old, 'fill-only', M).result.category, 'would-fill', 'mutant fills');
  assert.equal(run(base(), old).result.why, 'store-old', 'real module: unchecked');
});

test('break once: without the Brazil exclusion S1 reaches the Taiwan proof with a CVM series and throws', () => {
  const M = mutant("  if (policy.withholdThenFill && market !== 'BR' && res.withhold.length &&", "  if (policy.withholdThenFill && res.withhold.length &&");
  const s = base(), k = s.timeseries.revenueQEnds.indexOf('2025-06-30'), c = s.timeseries.revenueQ[k];
  if (typeof c === 'number') s.timeseries.revenueQ[k] = c * 1.05; else c.value *= 1.05;
  assert.throws(() => run(structuredClone(s), ctxOf(), 'fill-only', M), /keyOf is not a function/, 'mutant throws');
  assert.equal(run(s).result.category, 'would-withhold', 'real module: plain withhold');
});

test('break once: without the filing requirement Brazil fills before the next-year Q3 filing exists', () => {
  const M = mutant("    if (res.market === 'BR') {", "    if (res.market === 'BR' && x.latest['ITR ' + nextYear]) {"); // the condition before round 2
  assert.equal(run(beforeQ3Filing(), noQ3Filing(), 'fill-only', M).result.category, 'would-fill', 'mutant fills');
  assert.equal(run(beforeQ3Filing(), noQ3Filing()).result.fill.blocked, 'november-no-filing', 'real module blocks');
});

test('live files untouched (sha256 before = after)', () => {
  assert.deepEqual(LIVE.map(sha), liveBefore);
});

console.log(`\nexchange-quarter-check-br: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
