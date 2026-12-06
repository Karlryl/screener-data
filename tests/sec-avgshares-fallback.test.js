'use strict';
// Watcher for the stage-1 SEC fallback of the Yahoo average-share outage (lib/sec-avg-shares-fallback.js):
// a new fiscal year the carry left empty takes the 10-K weighted-average count of exactly that period from
// SEC companyfacts, fail-closed against the latest outstanding count and the newest stored average. Flag off
// (default) must leave the pull byte-identical to origin/main. No network: a recorded companyfacts body
// (HighPeak Energy, reduced) and stubs. Each check is made red once against a broken in-memory variant.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fixture } = require('./stale-quarter-reload.test.js');
const { NOW } = require('./stale-quarter-reload.test.js');

const ROOT = path.join(__dirname, '..');
const LIB_PATH = path.join(ROOT, 'lib', 'sec-avg-shares-fallback.js');
const LIB_SOURCE = fs.readFileSync(LIB_PATH, 'utf8');
const lib = require(LIB_PATH);
const FACTS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-companyfacts-hpk-avgshares.json'), 'utf8'));
const PULL_SOURCE = fs.readFileSync(path.join(ROOT, 'pull-yahoo.js'), 'utf8');
const D = 'diluted-average-shares', B = 'basic-average-shares';
const clone = o => JSON.parse(JSON.stringify(o));
const rows = (f, c = 'WeightedAverageNumberOfDilutedSharesOutstanding') => f.facts['us-gaap'][c].units.shares;

let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log('PASS ' + name); }

/** The lib compiled from a source with one replacement (anchor must hit exactly once), never the live file. */
function brokenLib(anchor, replacement) {
  if (anchor !== null) assert.equal(LIB_SOURCE.split(anchor).length, 2, 'anchor must hit once: ' + anchor);
  const m = new Module(LIB_PATH, module);
  m.filename = LIB_PATH; m.paths = Module._nodeModulePaths(path.dirname(LIB_PATH));
  m._compile(anchor === null ? LIB_SOURCE : LIB_SOURCE.replace(anchor, replacement), LIB_PATH);
  return m.exports;
}
async function redOnce(anchor, replacement, assertion) {
  const broken = brokenLib(anchor, replacement);
  await assert.rejects(async () => assertion(broken), assert.AssertionError);
}

// Resolved carry series as _resolveFTSAnnualShares returns it: 2025 is new (no stored average), 2024/2023 carried.
const p = (end, extra = {}) => ({ end, duration: '12M', currency: 'USD', unit: 'shares', fetchedAt: '2026-12-06T03:00:00.000Z', ...extra });
const resolvedFixture = () => ({
  ftsAnnualShares: [null, 129205000, 123020000], ftsAnnualSharesBasic: [null, null, null],
  sharesPeriods: [p('2025-12-31', { basis: 'shares-basis-unavailable' }), p('2024-12-31', { basis: D, carriedForward: 'snapshot' }),
    p('2023-12-31', { basis: D, carriedForward: 'snapshot' })],
  carried: 2, blocked: 0, noAverage: true,
});
const storedFixture = (basis = D) => new Map([['2024-12-31', { value: 129205000, period: p('2024-12-31', { basis }) }],
  ['2023-12-31', { value: 123020000, period: p('2023-12-31', { basis }) }]]);
const ctx = (over = {}) => ({ ticker: 'HPK', stored: storedFixture(), outstanding: 126000000, now: '2026-12-06T04:00:00.000Z',
  cik: () => '0001792849', getFacts: async () => FACTS, ...over });

// Pull-level fixture: stored snapshot with averages for 2024..2022, fresh outage answer with a new year 2025.
const ENDS_OLD = ['2024-12-31', '2023-12-31', '2022-12-31'], ENDS_NEW = ['2025-12-31', '2024-12-31', '2023-12-31'];
const fin = (ends, avg) => ends.slice().reverse().map((date, i) => ({ date, totalRevenue: 100 + i, ...(avg ? { dilutedAverageShares: avg[ends.length - 1 - i] } : {}) }));
const bs = ends => ends.slice().reverse().map((date, i) => ({ date, ordinarySharesNumber: 125000000 + i }));
const summary = { price: { currency: 'USD', regularMarketPrice: 100, marketCap: 1e12 }, financialData: { financialCurrency: 'USD' },
  quoteType: { quoteType: 'EQUITY' }, summaryProfile: { sector: 'Energy', industry: 'Oil & Gas E&P' },
  defaultKeyStatistics: { sharesOutstanding: 126000000 } };
async function pull({ pullSource = PULL_SOURCE, flag = '' } = {}) {
  const first = fixture({ annualResponses: { financials: fin(ENDS_OLD, [129205000, 123020000, 115000000]), 'cash-flow': fin(ENDS_OLD), 'balance-sheet': bs(ENDS_OLD) },
    summaryResponse: summary });
  await first.run(); const s = first.stored('OLD');
  s.meta.fundamentalsTimeseriesFetchedAt = s.meta.fundamentalsAsOf = '2026-09-20T02:17:00Z';
  const next = fixture({ snapshots: [s], annualResponses: { financials: fin(ENDS_NEW), 'cash-flow': fin(ENDS_NEW), 'balance-sheet': bs(ENDS_NEW) },
    summaryResponse: summary, manual: ['OLD'], now: NOW + 86400000, pullSource,
    env: { STALE_QUARTER_RELOAD: 'local', SEC_AVG_SHARES_FALLBACK: flag } });
  next.files.delete(path.join(ROOT, 'fundamentals-cache/OLD.json'));
  const m = await next.run(); assert.equal(m.results[0].status, 'ok');
  // _quality.computedAt is wall-clock time from a required module (not the fixture clock): normalised, all else byte for byte.
  const text = next.files.get(path.resolve(next.out, 'OLD.json')).toString().replace(/"computedAt":"[^"]*"/g, '"computedAt":"<clock>"');
  return { m, text, out: next.stored('OLD'),
    shard: JSON.parse(next.files.get(path.resolve(next.out, '_manifest.json'))) };
}
// Live reader stubbed for every pull-level check: the test must never reach the network.
let fetchCalls = 0;
lib.fetchCompanyfacts = async () => { fetchCalls++; return FACTS; };
lib.cikOf = t => (t === 'OLD' ? '0001792849' : null);

(async () => {
  // --- period matching on the recorded body ---------------------------------------------------------
  const periodMatch = l => {
    const d = l.pickAnnualAverage(FACTS, '2025-12-31', D), b = l.pickAnnualAverage(FACTS, '2025-12-31', B);
    assert.equal(d.value, 125330000); assert.equal(b.value, 125265000);
    assert.equal(d.concept, 'us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding');
    assert.equal(d.accession, '0001437749-26-007770'); assert.equal(d.filed, '2026-03-11'); assert.equal(d.form, '10-K');
    assert.equal(l.pickAnnualAverage(FACTS, '2024-12-31', D).value, 129205000, 'comparative re-reported in two 10-Ks: same value');
    assert.equal(l.pickAnnualAverage(FACTS, '2025-12-30', D).reason, 'no-fact-for-period', 'end must be equal, not near');
  };
  await check('period match: exact end, 10-K, latest filing, diluted and basic by basis', () => periodMatch(lib));
  await check('break-once: end matched loosely goes red', () => redOnce('r && r.end === end', 'r && r.end.slice(0, 4) === end.slice(0, 4)', periodMatch));

  const wrongDuration = l => {
    const f = clone(FACTS); for (const r of rows(f)) if (r.end === '2025-12-31' && r.form === '10-K') r.start = '2025-07-01';
    assert.equal(l.pickAnnualAverage(f, '2025-12-31', D).reason, 'duration-out-of-range');
    const f53 = clone(FACTS); for (const r of rows(f53)) if (r.end === '2025-12-31' && r.form === '10-K') r.start = '2024-12-27';
    assert.equal(l.pickAnnualAverage(f53, '2025-12-31', D).value, 125330000, '53-week year (369 days) accepted');
  };
  await check('wrong duration (6 months under a 10-K) rejected, 53-week year accepted', () => wrongDuration(lib));
  await check('break-once: no duration check goes red', () => redOnce('days(r) >= MIN_DAYS && days(r) <= MAX_DAYS', 'true', wrongDuration));

  const tenQ = l => {
    assert(rows(FACTS).some(r => r.end === '2025-09-30' && r.form === '10-Q'), 'precondition: recorded 10-Q facts for 2025-09-30');
    assert.equal(l.pickAnnualAverage(FACTS, '2025-09-30', D).reason, 'form-not-10k');
    const f = clone(FACTS); for (const r of rows(f)) if (r.end === '2025-12-31') { r.form = '20-F'; }
    assert.equal(l.pickAnnualAverage(f, '2025-12-31', D).reason, 'form-not-10k', '20-F filers stay out in stage 1');
  };
  await check('10-Q (and 20-F) facts rejected', () => tenQ(lib));
  await check('break-once: no form check goes red', () => redOnce('FORMS.has(r.form)', 'true', tenQ));

  const unit = l => {
    const f = clone(FACTS), u = f.facts['us-gaap'].WeightedAverageNumberOfDilutedSharesOutstanding.units;
    u.pure = u.shares; delete u.shares;
    assert.equal(l.pickAnnualAverage(f, '2025-12-31', D).reason, 'unit-mismatch');
    const z = clone(FACTS); for (const r of rows(z)) if (r.end === '2025-12-31') r.val = 0;
    assert.equal(l.pickAnnualAverage(z, '2025-12-31', D).reason, 'non-positive-value', 'a reported 0 is no share count (T2)');
  };
  await check('unit other than "shares" and value 0 rejected', () => unit(lib));
  await check('break-once: any unit accepted goes red', () => redOnce(
    "  if (!Array.isArray(units.shares)) return { reason: 'unit-mismatch' };\n  const atEnd = units.shares.filter(",
    '  const atEnd = (units.shares || Object.values(units)[0]).filter(', unit));

  // --- fill and the fail-closed bound -------------------------------------------------------------
  const fill = async l => {
    const r = await l.fillFromSec(resolvedFixture(), ctx());
    assert.equal(r.filled, 1); assert.deepEqual(r.rejected, []);
    assert.deepEqual(r.resolved.ftsAnnualShares, [125330000, 129205000, 123020000]);
    const c = r.resolved.sharesPeriods[0];
    assert.equal(c.basis, D); assert.equal(c.carriedForward, 'sec-companyfacts'); assert.equal(c.fetchedAt, '2026-12-06T04:00:00.000Z');
    assert.deepEqual(c.secSource, { concept: 'us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding', accession: '0001437749-26-007770',
      filed: '2026-03-11', form: '10-K', start: '2025-01-01', end: '2025-12-31' });
    const basic = await l.fillFromSec(resolvedFixture(), ctx({ stored: storedFixture(B) }));
    assert.equal(basic.resolved.ftsAnnualShares[0], 125265000, 'basic basis takes the basic concept');
    assert.equal(basic.resolved.sharesPeriods[0].basis, B);
  };
  await check('fill: new year from the matching concept, source on the period', () => fill(lib));

  const bound = async l => {
    for (const [over, reason] of [[{ outstanding: 126000 }, 'outside-outstanding-bound'],          // unit error class (MCD, CAMT)
      [{ outstanding: 126000000 * 20 }, 'outside-outstanding-bound'],                               // ADS class
      [{ outstanding: null }, 'no-outstanding-reference'],
      [{ stored: new Map([['2024-12-31', { value: 129205000 * 5, period: p('2024-12-31', { basis: D }) }]]) }, 'outside-previous-year-bound']]) { // Up-C class (CVNA)
      const r = await l.fillFromSec(resolvedFixture(), ctx(over));
      assert.equal(r.filled, 0, reason); assert.deepEqual(r.rejected, [reason]);
      assert.equal(r.resolved.ftsAnnualShares[0], null, 'fail-closed: no value');
      assert.equal(r.resolved.sharesPeriods[0].basis, 'shares-basis-unavailable');
      assert.equal(r.resolved.sharesPeriods[0].secFallbackRejected, reason);
    }
    assert.equal(l.implausible(125330000, 125330000 * 2, 129205000), null, 'edge ratio 0.5 inclusive');
    assert.equal(l.implausible(125330000, 125330000 * 2.01, 129205000), 'outside-outstanding-bound');
  };
  await check('plausibility bound fail-closed: outside -> no fill, counted reason on the period', () => bound(lib));
  await check('break-once: bound not applied goes red', () => redOnce('const why = implausible(hit.value, ctx.outstanding, previous);', 'const why = null;', bound));

  await check('only new years of a carried series; non-US listing, 404 and fetch error stay gaps with a reason', async () => {
    const old = resolvedFixture(); old.sharesPeriods[0] = p('2022-12-31', { basis: 'shares-basis-unavailable' });
    assert.equal((await lib.fillFromSec(old, ctx())).filled, 0, 'an older hole is not a new year');
    const notCarried = { ...resolvedFixture(), carried: 0 };
    assert.equal((await lib.fillFromSec(notCarried, ctx())).resolved, notCarried, 'balance-sheet fallback series untouched in stage 1');
    const blocked = resolvedFixture(); blocked.sharesPeriods[0].carryBlocked = 'period-duration-mismatch';
    assert.equal((await lib.fillFromSec(blocked, ctx())).filled, 0);
    const real = require(LIB_PATH);
    const cikOf = brokenLib(null).cikOf;   // unstubbed reader on the real CIK map (fresh copy, no stub)
    assert.equal(cikOf('HPK'), '0001792849'); assert.equal(cikOf('BP.L'), null);
    assert.deepEqual((await real.fillFromSec(resolvedFixture(), ctx({ cik: cikOf, ticker: 'BP.L' }))).rejected, ['not-us-sec-listing']);
    assert.deepEqual((await real.fillFromSec(resolvedFixture(), ctx({ getFacts: async () => null }))).rejected, ['no-companyfacts']);
    assert.deepEqual((await real.fillFromSec(resolvedFixture(), ctx({ getFacts: async () => { throw new Error('HTTP 429'); } }))).rejected, ['fetch-failed']);
  });

  // --- pull level: flag on fills and counts; flag off is byte-identical to origin/main ---------------
  await check('pullAll with the flag on: snapshot carries the SEC year and source, shard counter 1', async () => {
    fetchCalls = 0;
    const { out, shard } = await pull({ flag: '1' });
    assert.deepEqual(out.annual.annualShares, [125330000, 129205000, 123020000]);
    const c = out.meta.statementPeriods.annualShares[0];
    assert.equal(c.carriedForward, 'sec-companyfacts'); assert.equal(c.secSource.accession, '0001437749-26-007770');
    assert.equal(shard._silentErrors.sharesSecFallback, 1); assert.equal(shard._silentErrors.sharesSecFallbackRejected, 0);
    assert.equal(fetchCalls, 1);
  });

  await check('pullAll: a fault inside the fallback never fails the ticker (gap kept, counted as rejected)', async () => {
    const saved = lib.fillFromSec; lib.fillFromSec = async () => { throw new Error('fixture fault'); };
    try {
      const { out, shard } = await pull({ flag: '1' });
      assert.deepEqual(out.annual.annualShares, [null, 129205000, 123020000]);
      assert.equal(shard._silentErrors.sharesSecFallback, 0); assert.equal(shard._silentErrors.sharesSecFallbackRejected, 1);
    } finally { lib.fillFromSec = saved; }
  });

  let mainSource = null;
  try { mainSource = execFileSync('git', ['show', 'origin/main:pull-yahoo.js'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 }); } catch { /* no git */ }
  const flagOff = async l => {
    const saved = lib.enabled; lib.enabled = l.enabled;
    try {
      fetchCalls = 0;
      const now = await pull({ flag: '' }), also = await pull({ flag: 'true' });   // only exactly "1" switches it on
      assert.equal(fetchCalls, 0, 'flag off: no SEC request');
      assert.deepEqual(now.out.annual.annualShares, [null, 129205000, 123020000]);
      const d = [...now.text].findIndex((ch, i) => ch !== also.text[i]);
      assert.equal(d, -1, 'flag "true" is off too; first difference at ' + d + ': ' + now.text.slice(Math.max(0, d - 120), d + 60) + ' | ' + also.text.slice(Math.max(0, d - 120), d + 60));
      if (mainSource) {
        const main = await pull({ pullSource: mainSource, flag: '' });
        const at = [...now.text].findIndex((ch, i) => ch !== main.text[i]);
        assert.equal(at === -1 && now.text.length === main.text.length, true, 'flag off: snapshot byte-identical to origin/main, first difference at ' + at + ': ' + now.text.slice(Math.max(0, at - 80), at + 80) + ' | main: ' + main.text.slice(Math.max(0, at - 80), at + 80));
        const strip = m => { const se = { ...m._silentErrors }; delete se.sharesSecFallback; delete se.sharesSecFallbackRejected; return { ...m, _silentErrors: se }; };
        assert.deepEqual(strip(now.shard), strip(main.shard), 'flag off: manifest equal apart from the two new zero counters');
      }
    } finally { lib.enabled = saved; }
  };
  await check('flag off (default): byte-identical to origin/main, no SEC request' + (mainSource ? '' : ' (origin/main not readable: main comparison skipped)'), () => flagOff(lib));
  await check('break-once: a flag that is always on goes red', () => redOnce("return env.SEC_AVG_SHARES_FALLBACK === '1';", 'return true;', flagOff));

  // --- merge-shard-manifests sums the new counters ------------------------------------------------
  const mergePath = path.join(ROOT, 'scripts', 'merge-shard-manifests.js');
  const mergeSource = fs.readFileSync(mergePath, 'utf8');
  const merged = async merge => {
    const on = (await pull({ flag: '1' })).shard, off = (await pull({ flag: '' })).shard;
    const old = { ...off }; delete old._silentErrors;
    const m = merge([on, on, off, old], 4, 4);
    assert.equal(m.n_shards_valid, 4);
    assert.equal(m._silentErrors.sharesSecFallback, 2); assert.equal(m._silentErrors.sharesSecFallbackRejected, 0);
  };
  await check('merge-shard-manifests sums sharesSecFallback; older shards add 0', () => merged(require(mergePath).mergeManifests));
  await check('break-once: a merge list without the new counter goes red', async () => {
    const anchor = "'sharesCarryBlocked', 'sharesSecFallback', ";
    assert.equal(mergeSource.split(anchor).length, 2, 'anchor must hit once');
    const m = new Module(mergePath, module); m.filename = mergePath; m.paths = Module._nodeModulePaths(path.dirname(mergePath));
    m._compile(mergeSource.replace(anchor, "'sharesCarryBlocked', "), mergePath);
    await assert.rejects(async () => merged(m.exports.mergeManifests), assert.AssertionError);
  });

  console.log(`\nSEC average-share fallback: ${passed} PASS`);
})().catch(e => { console.error('FAIL', e && e.stack || e); process.exit(1); });
