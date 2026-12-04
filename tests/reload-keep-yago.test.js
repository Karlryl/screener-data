'use strict';
// tests/reload-keep-yago.test.js — standalone runner (node tests/reload-keep-yago.test.js, exit 0/1).
// Class R (A) + diagnosis 5a (23.11.2026): Yahoo's quarterly window slid forward (Q3 2026 in, Q1 and Q2 2025 out), and
// historyIsThinner rejected the whole reload ("more periods dropped than added"). Real record: COFORGE.BO of 21.11.2026;
// the candidate carries the revenue window Yahoo returned on 23.11.2026 (tests/fixtures/reload-keep-yago-coforge.json).
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { Module, createRequire } = require('node:module');
const H = require('../lib/reload-history.js');
const F = require('./fixtures/reload-keep-yago-coforge.json');

const LIB = path.join(path.resolve(__dirname, '..'), 'lib', 'reload-history.js');
const sha = () => crypto.createHash('sha256').update(fs.readFileSync(LIB)).digest('hex');
const liveBefore = sha();
const clone = x => structuredClone(x), v = r => typeof r === 'number' ? r : r?.value;
const Q = ['revenueQ', 'opIncQ', 'grossProfitQ', 'netIncomeQ'];
let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.error('FAIL   ' + name + '\n       ' + (e && e.stack || e)); }
}
function libCopy(oldLine, newLine) {
  const lines = fs.readFileSync(LIB, 'utf8').split(/\r?\n/);
  assert.equal(lines.filter(l => l === oldLine).length, 1, 'Exact whole-line mutation anchor: ' + oldLine);
  const m = new Module(LIB, module); m.filename = LIB; m.paths = module.paths; m.require = createRequire(LIB);
  m._compile(lines.map(l => l === oldLine ? newLine : l).join('\n'), LIB);
  return m.exports;
}
const prior = () => clone(F.snapshot);
// Yahoo's window of 23.11.2026: revenue in million INR at the stored rate (or `fx`); siblings keep the stored value
// where the period is shared, null where it is new.
function candidate(p, fx = p.meta.fxRateApplied) {
  const ends = Object.keys(F.yahoo20261123).sort().reverse(), next = clone(p);
  next.meta.fxRateApplied = fx;
  const r = fx / p.meta.fxRateApplied;
  const shared = (f, e) => { const pe = p.timeseries[f + 'Ends'] || p.timeseries.revenueQEnds, i = pe.indexOf(e);
    return i >= 0 && v(p.timeseries[f][i]) != null ? { value: v(p.timeseries[f][i]) * r } : null; };
  next.timeseries.revenueQ = ends.map(e => ({ value: F.yahoo20261123[e] * 1e6 * fx }));
  for (const f of ['opIncQ', 'grossProfitQ', 'netIncomeQ']) next.timeseries[f] = ends.map(e => shared(f, e));
  for (const f of ['revenueQ', 'opIncQ', 'grossProfitQ']) next.timeseries[f + 'Ends'] = ends.slice();
  for (const f of Q) next.meta.statementPeriods[f] = ends.map(e => ({ end: e, duration: '3M', currency: 'INR', unit: 'currency', basis: 'yahoo-statement', fetchedAt: '2026-11-23T07:07:27.000Z' }));
  return next;
}
const at = (s, f, e) => v(s.timeseries[f][(s.timeseries[f + 'Ends'] || s.timeseries.revenueQEnds).indexOf(e)]);

test('COFORGE.BO: Q2 and Q1 2025 slid out of the window are kept; the reload is no longer thinner; Q3 2026 has its year-ago pair', () => {
  const p = prior(), next = candidate(p);
  assert.equal(H.historyIsThinner(next, p), true, 'before: the 21.11. rejection');
  const window = clone(next.timeseries.revenueQ);
  H.preserveReloadHistory(next, p);
  assert.deepEqual(next.timeseries.revenueQEnds, ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31']);
  assert.deepEqual(next.timeseries.revenueQ.slice(0, 5), window, 'the window itself is untouched');
  for (const f of Q) {
    assert.equal(next.timeseries[f].length, 7, f + ' aligned');
    if (next.timeseries[f + 'Ends']) assert.deepEqual(next.timeseries[f + 'Ends'], next.timeseries.revenueQEnds, f + ' ends');
    assert.equal(next.meta.statementPeriods[f].length, 7, f + ' statement periods');
    for (const e of ['2025-06-30', '2025-03-31']) assert.equal(at(next, f, e), at(p, f, e), f + ' ' + e + ' kept from the stored record');
  }
  assert.ok(next.meta.reloadHistoryRetained.some(r => r.field === 'revenueQ' && r.end === '2025-06-30' && r.outsideNewWindow));
  assert.ok(!(next.meta.reloadHistoryGaps || []).some(g => g.reason === 'outside-new-periods' && ['2025-06-30', '2025-03-31'].includes(g.end)));
  assert.equal(H.historyIsThinner(next, p), false, 'after: accepted');
  const g = at(next, 'revenueQ', '2026-09-30') / at(next, 'revenueQ', '2025-09-30') - 1;
  assert.ok(Math.abs(g * 100 - (61708 / 40164 - 1) * 100) < 1e-9, 'Q3 2026 against Q3 2025 from the same window');
});
test('only year-ago partners are kept: a stored quarter that pairs with no window quarter is dropped as before', () => {
  const p = prior();
  for (const f of Q) { p.timeseries[f] = [...p.timeseries[f], { value: 1 }]; if (p.timeseries[f + 'Ends']) p.timeseries[f + 'Ends'] = [...p.timeseries[f + 'Ends'], '2024-06-30'];
    p.meta.statementPeriods[f] = [...p.meta.statementPeriods[f], { end: '2024-06-30', duration: '3M', currency: 'INR', unit: 'currency', basis: 'yahoo-statement' }]; }
  p.timeseries.revenueQEnds = p.timeseries.revenueQEnds.slice(); // revenueQEnds already extended above
  const next = candidate(p); H.preserveReloadHistory(next, p);
  assert.ok(!next.timeseries.revenueQEnds.includes('2024-06-30'));
  assert.equal(next.timeseries.revenueQEnds.at(-1), '2025-03-31');
});
test('a new FX rate restores the kept quarters from INR at the new rate; another original currency keeps nothing', () => {
  const p = prior(), fx = p.meta.fxRateApplied * 0.97, next = candidate(p, fx);
  H.preserveReloadHistory(next, p);
  const inr = at(p, 'revenueQ', '2025-06-30') / p.meta.fxRateApplied;
  assert.ok(Math.abs(at(next, 'revenueQ', '2025-06-30') - inr * fx) <= 1e-6);
  assert.deepEqual(next.meta.reloadHistoryRetained.find(r => r.field === 'revenueQ' && r.end === '2025-06-30').fxRescaled, { from: p.meta.fxRateApplied, to: fx });
  const q = prior(), other = candidate(q); other.meta.reportingCurrencyOriginal = 'EUR';
  H.preserveReloadHistory(other, q);
  assert.equal(other.timeseries.revenueQEnds.at(-1), '2025-09-30');
});
test('break once: without the partner filter or without moving sibling ends, the checks turn red', () => {
  const partner = lib => { const p = prior();
    for (const f of Q) { p.timeseries[f] = [...p.timeseries[f], { value: 1 }]; if (p.timeseries[f + 'Ends']) p.timeseries[f + 'Ends'] = [...p.timeseries[f + 'Ends'], '2024-06-30'];
      p.meta.statementPeriods[f] = [...p.meta.statementPeriods[f], { end: '2024-06-30', duration: '3M', currency: 'INR', unit: 'currency', basis: 'yahoo-statement' }]; }
    const next = candidate(p); lib.preserveReloadHistory(next, p);
    assert.ok(!next.timeseries.revenueQEnds.includes('2024-06-30'), 'partners only'); };
  partner(H);
  assert.throws(() => partner(libCopy("  const slid = [...new Set(pts.revenueQEnds.filter(e => day(e) && e < oldest && partners.has(e)))].sort().reverse();",
    "  const slid = [...new Set(pts.revenueQEnds.filter(e => day(e) && e < oldest))].sort().reverse();")), /partners only/);
  const sib = lib => { const p = prior(), next = candidate(p); lib.preserveReloadHistory(next, p);
    assert.deepEqual(next.timeseries.grossProfitQEnds, next.timeseries.revenueQEnds, 'sibling ends move with revenue'); };
  sib(H);
  assert.throws(() => sib(libCopy("        if (Array.isArray(nts[field + 'Ends'])) nts[field + 'Ends'] = [...nts[field + 'Ends'], end];",
    "        if (field === 'revenueQ') nts[field + 'Ends'] = [...nts[field + 'Ends'], end];")), /sibling ends move with revenue/);
});
// Live run of 04.12.2026 (tests/fixtures/reload-keep-yago-20261204.json: real candidates and stored records). On 23.11.
// this branch rejected 385 reloads against 317 for #153; 66 of the 73 extra on netIncomeQ. Cause, measured on ELO.OL:
// Yahoo's netIncomeQ has no own Ends and one undated trailing row (7 cells for 6 quarters); appending a kept quarter to
// revenueQ made it as long as revenueQ, so it was suddenly dated by revenueQEnds and its empty last cell read as a lost
// 2025-03-31 value (and the candidate's netIncomeQ could not be dated for the series-basis check at all).
const G = require('./fixtures/reload-keep-yago-20261204.json');
const real = t => ({ next: clone(G[t].pre), prev: clone(G[t].prev) });
const qv = (s, f, e) => { const ts = s.timeseries, own = ts[f + 'Ends'];
  const d = own || (ts[f].length === ts.revenueQ.length ? ts.revenueQEnds : s.meta.statementPeriods[f].map(p => p?.end));
  const i = d.indexOf(e); return i < 0 ? undefined : v(ts[f][i]); };
const restored = (p, n, f, e) => qv(p, f, e) / p.meta.fxRateApplied * n.meta.fxRateApplied;
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
test('ELO.OL (live 04.12.): #153 accepts, the unfixed keep rejected; now accepted and Q1 2025 kept whole, netIncomeQ in its undated slot', () => {
  const { next, prev } = real('ELO.OL'), window = clone(next.timeseries);
  H.preserveReloadHistory(next, prev);
  assert.equal(H.historyIsThinner(next, prev), false);
  assert.equal(next.timeseries.revenueQEnds.at(-1), '2025-03-31');
  for (const f of Q) assert.ok(near(qv(next, f, '2025-03-31'), restored(prev, next, f, '2025-03-31')), f + ' 2025-03-31 restored at the new rate');
  assert.equal(next.meta.statementPeriods.netIncomeQ[6].end, '2025-03-31', 'the slot is dated');
  assert.deepEqual(next.timeseries.revenueQ.slice(0, 6), window.revenueQ, 'window revenue untouched');
  assert.deepEqual(next.timeseries.netIncomeQ.slice(0, 6), window.netIncomeQ.slice(0, 6), 'window net income untouched');
});
test('COFORGE.NS (live 04.12.): a filled undated netIncomeQ slot equal to the stored Q2 2025 value is dated, Q1 2025 is appended', () => {
  const { next, prev } = real('COFORGE.NS'), slot = next.timeseries.netIncomeQ[5];
  assert.equal(H.historyIsThinner(next, prev), true, 'before: rejected');
  H.preserveReloadHistory(next, prev);
  assert.equal(H.historyIsThinner(next, prev), false);
  assert.deepEqual(next.timeseries.revenueQEnds.slice(-2), ['2025-06-30', '2025-03-31']);
  assert.equal(next.timeseries.netIncomeQ[5], slot, "Yahoo's own value stays");
  assert.ok(near(v(slot), restored(prev, next, 'netIncomeQ', '2025-06-30')));
  assert.ok(near(qv(next, 'netIncomeQ', '2025-03-31'), restored(prev, next, 'netIncomeQ', '2025-03-31')));
});
// Each guard once with its own mutation; the mutated module must fail the same check (test data only, sha256 compared).
const kept = s => s.timeseries.revenueQEnds.length > 5;
test('guard: a filled slot that differs from the stored value is not dated (break once)', () => {
  const run = lib => { const { next, prev } = real('COFORGE.NS'); next.timeseries.netIncomeQ[5] = { value: v(next.timeseries.netIncomeQ[5]) * 1.1 };
    lib.preserveReloadHistory(next, prev); assert.ok(!kept(next) && !next.meta.statementPeriods.netIncomeQ[5]?.end, 'foreign slot keeps nothing'); };
  run(H);
  assert.throws(() => run(libCopy('    if (rows.some(r => r.foreign)) break;', '    if (false) break;')), /foreign slot keeps nothing/);
});
test('guard: a dated longer sibling is never re-dated by a kept quarter (break once)', () => {
  const run = lib => { const { next, prev } = real('ELO.OL');
    next.timeseries.netIncomeQ[6] = { value: 5e6 }; next.meta.statementPeriods.netIncomeQ[6] = { end: '2024-12-31', duration: '3M' };
    lib.preserveReloadHistory(next, prev); assert.ok(next.timeseries.revenueQEnds.length === 6, 'no re-dating'); };
  run(H);
  assert.throws(() => run(libCopy('      && nts[f].length === len + 1)) break;', '      && false)) break;')), /no re-dating/);
});
test('guard: a stored value that cannot be restored keeps the whole quarter out, never an empty cell over it (break once)', () => {
  const run = lib => { const { next, prev } = real('COFORGE.NS');
    next.timeseries.opIncQ[2] = { value: v(next.timeseries.opIncQ[2]) * 1.01 }; // Yahoo revised a shared quarter: basis changed
    lib.preserveReloadHistory(next, prev);
    for (const e of next.timeseries.revenueQEnds.slice(5)) for (const f of Q) if (Number.isFinite(qv(prev, f, e))) assert.ok(Number.isFinite(qv(next, f, e)), 'no lost value ' + f + ' ' + e);
    assert.ok(!kept(next), 'quarter kept out'); };
  run(H);
  assert.throws(() => run(libCopy('    if (rows.some(r => r.lost)) continue;', '    if (false) continue;')), /no lost value|quarter kept out/);
});
test('guard: the candidate netIncomeQ is dated by its statement periods for the series-basis check (break once)', () => {
  const run = lib => { const { next, prev } = real('ELO.OL'); lib.preserveReloadHistory(next, prev);
    assert.ok(Number.isFinite(qv(next, 'netIncomeQ', '2025-03-31')), 'net income restored'); };
  run(H);
  assert.throws(() => run(libCopy('    const oe = datedEnds(o, previous.meta?.statementPeriods, field), ne = datedEnds(n, snap.sp, field);',
    '    const oe = ends(o, field), ne = ends(n, field);')), /net income restored/);
});
test('guard: kept quarters that would make the record thinner are dropped again (break once)', () => {
  // The stored netIncomeQ has one more (empty) cell than its statement periods: historyIsThinner still dates it by
  // those periods, the keep step cannot, so a kept 2025-03-31 would be empty where the stored record shows a value.
  const run = lib => { const { next, prev } = real('ELO.OL'); prev.timeseries.netIncomeQ = [...prev.timeseries.netIncomeQ, null];
    lib.preserveReloadHistory(next, prev); assert.equal(lib.historyIsThinner(next, prev), false, 'never thinner than without keeping'); assert.ok(!kept(next) || next.timeseries.revenueQEnds.length === 6); };
  run(H);
  assert.throws(() => run(libCopy("    if ((next.timeseries?.revenueQEnds || []).length !== (was.ts.revenueQEnds || []).length && historyIsThinner(next, previous)",
    '    if (false && historyIsThinner(next, previous)')), /never thinner/);
});
test('live module unchanged by this test run', () => assert.equal(sha(), liveBefore));

console.log(`reload-keep-yago: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
