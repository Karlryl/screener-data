'use strict';
// Run standalone: node tests/official-cycle-rows.test.js (exit 0 green, 1 red).
// The cycle deduction in a whole scoring run on official records (W17, method decision of 2026-12-28, point 5): what the threshold is learned on,
// and what a row says about a short history or a missing pair of years.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
process.env.RUN_DATE_UTC = '2026-12-19'; // the scoring takes the data day from here when it loads
const { assemble, atNoon } = require('../scripts/official-snapshot-shadow.js');
const S = require('../src/scoring/score.js'), W = require('../scripts/write-findash-export.js'), formulas = require('../src/scoring/formulas/index.js');
const F = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures/official-poison/firms.json.gz'))));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'official-cycle-rows-'));
const put = (name, value) => { const f = path.join(TMP, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, value); };
// One firm that reports in US dollars, so no rate of the exchange rate store is needed.
const ONE = 'AAPL', only = (list) => list.filter((x) => x.ticker === ONE);
put('fx.json', '{}'); put('size/listings.json', JSON.stringify(only(F.size))); put('dates/listings.json', JSON.stringify(only(F.dates))); put('admission/listings.json', JSON.stringify(only(F.admission))); put('admission/report.json', JSON.stringify({ asOf: F.asOf }));
put('ciks.json', JSON.stringify(F.ciks)); put('statements/statements.ndjson.gz', zlib.gzipSync(F.statements.map((s) => JSON.stringify(s)).join('\n')));
let failed = 0;
const check = (name, fn) => { try { atNoon(F.asOf, fn); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.stack).slice(0, 700)); } };

(async () => {
  const { records } = await assemble({ statements: path.join(TMP, 'statements'), dates: path.join(TMP, 'dates'), size: path.join(TMP, 'size'), admission: path.join(TMP, 'admission'), ciks: path.join(TMP, 'ciks.json'), fx: path.join(TMP, 'fx.json'), asOf: F.asOf, rawOf: (t) => F.raw[t] || null });
  const base = records.find((r) => r.ticker === ONE).snapshot;
  // Copies of one firm that differ in their pairs only; pairs newest first: [change of revenue, sign of the newer year, sign of the older one].
  const firm = (ticker, pairs) => { const s = structuredClone(base); s.meta.ticker = ticker; s.meta.name = 'Firm ' + ticker; s.identifier = { primary: 'ISIN', value: ticker };
    s.yearPairs = { ends: Array.from({ length: pairs.length + 1 }, (_, i) => `${2025 - i}-12-31`), revenueChange: pairs.map((p) => p[0]), signNewer: pairs.map((p) => p[1]), signOlder: pairs.map((p) => p[2]) }; return s; };
  const up = [1.1, 1, 1], fell = (dd) => [[1 - dd, 1, -1], [1.1, -1, 1], up, up, up, up], falls = [0, 0, 0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.55];
  const universe = [...falls.map((dd, i) => firm('F' + i, fell(dd))), firm('SHORT', [[0.5, 1, -1], [1, -1, 1]]), firm('TWO', [[0.01, 1, 1]]), firm('OPEN', [[0.9, 1, -1], [null, -1, 1], [0.9, 1, -1]])];
  const run = (opts) => S.scoreUniverse(universe, formulas, opts), results = run(), t = results.calibration.cycleDDThreshold, of = (x) => results.find((e) => e.ticker === x);

  check('the threshold: every routed firm with three whole years, real zeros included, an open history and two years left out', () => {
    assert.ok(universe.every((s) => of(s.meta.ticker).action === 'route'));
    assert.ok(Math.abs(t - S.quantile([...falls, 0.5], S.CYCLE_DD_PCTL)) < 1e-12, 'threshold ' + t);
    const more = S.scoreUniverse(universe.filter((s) => !['OPEN', 'TWO'].includes(s.meta.ticker)), formulas, {});
    assert.equal(more.calibration.cycleDDThreshold, t, 'the two left out move nothing');
  });
  check('a frozen ruler of the old series never stands in: the threshold is learned on the pairs it is held against', () => {
    const frozen = structuredClone(results.calibration); frozen.cycleDDThreshold = 0.9;
    const again = run({ refCalibration: frozen });
    assert.equal(again.calibration.cycleDDThreshold, t);
    assert.equal(again.find((e) => e.ticker === 'F12')._factorCycle, of('F12')._factorCycle);
  });
  check('the row says how many years were compared, and that an open history is not proven', () => {
    const ranked = S.produceRankings(results, { topN: 50, overviewFull: true }), rows = Object.values(ranked.full).flatMap((b) => [...b.profitable, ...b.unprofitable]), row = (x) => rows.find((r) => r.ticker === x);
    assert.deepEqual([row('F0').cycleYears, row('SHORT').cycleYears, row('OPEN').cycleYears], [7, 3, 4]);
    assert.deepEqual([row('OPEN').cycleOpen, row('OPEN').factors.cycle], ['Schwankung nicht vollständig belegt', 1]);
    assert.ok(!('cycleOpen' in row('F0')) && !('cycleOpen' in row('SHORT')));
    assert.ok(row('SHORT').factors.cycle < 1, 'a short history counts with the years it has');
    for (const m of [W.mapBoardRow(row('OPEN'), 0), W.mapOverviewRow(ranked.overviewFull.find((r) => r.ticker === 'OPEN') || ranked.overview.find((r) => r.ticker === 'OPEN'), 0)]) assert.deepEqual([m.cycleYears, m.cycleOpen], [4, 'Schwankung nicht vollständig belegt']);
    assert.doesNotMatch(JSON.stringify([ranked, rows.map((r) => W.mapBoardRow(r, 0))]), /yearPairs|revenueChange|signNewer|signOlder/, 'the internal chain reached a row');
  });
  check('a local measurement over seventeen years learns its own threshold, marks every row, and none of them can be exported', () => {
    const { OPTION } = require('../lib/cycle-window.js'), old = ['CI', 'GITHUB_ACTIONS', OPTION].map((k) => [k, process.env[k]]);
    // Ten more years behind the seven: the firms without a fall get one there.
    const deep = universe.map((s, i) => { const c = structuredClone(s), y = c.yearPairs; if (y.ends.length !== 7) return c;
      for (let k = 0; k < 10; k++) { y.ends.push(`${2018 - k}-12-31`); y.revenueChange.push(k === 5 ? 0.3 + i / 50 : 1); y.signNewer.push(1); y.signOlder.push(1); } return c; });
    const seven = S.scoreUniverse(deep, formulas, {});
    assert.equal(seven.calibration.cycleDDThreshold, t, 'the rule reads the seven newest years, however many the record holds');
    let rows, long;
    try {
      delete process.env.CI; delete process.env.GITHUB_ACTIONS; process.env[OPTION] = '17';
      long = S.scoreUniverse(deep, formulas, {}); rows = Object.values(S.produceRankings(long, { topN: 50 }).full).flatMap((b) => [...b.profitable, ...b.unprofitable]);
      assert.throws(() => W.mapBoardRow(rows[0], 0), /not published/);
    } finally { for (const [k, v] of old) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    assert.ok(long.calibration.cycleDDThreshold > t);
    assert.ok(rows.length === universe.length && rows.every((r) => r.measuredCycleYears === 17));
    // The option is gone when the export runs later, and a firm with three years looks like one of the rule: the mark still stops it.
    const short = rows.find((r) => r.ticker === 'SHORT');
    assert.equal(short.cycleYears, 3);
    for (const m of [W.mapBoardRow, W.mapOverviewRow]) assert.throws(() => m(short, 0), /measuring run is not published/);
    assert.ok(!JSON.stringify(S.produceRankings(seven, { topN: 50 })).includes('measuredCycleYears'));
    // The check in front of the publication does not know the number either.
    const { differences } = require('../scripts/official-export-check.js'), found = (r) => differences(r, { meta: {} }).filter((d) => /cycleYears/i.test(d));
    assert.deepEqual([found({ ticker: 'SHORT', cycleYears: 3 }), found({ ticker: 'SHORT', cycleYears: 3, measuredCycleYears: 17 })], [[], ['measuredCycleYears, a number nobody has classed']]);
  });
  check('the history of the boards and the list of the newcomers take nothing from a measuring run', () => {
    const H = require('../scripts/write-board-history.js'), N = require('../scripts/write-newcomer-log.js'), row = { ticker: 'AAA', rank: 1, score: 90, scoreBase: 89, scoreShrunk: 89, coverageAxes: '7/7', lamps: [], axisBreakdown: [] };
    for (const [name, mark] of [['rule', {}], ['measured', { measuredCycleYears: 17 }]]) {
      const base = path.join(TMP, name), left = () => ['board-history', 'data-health', 'newcomer-log'].filter((d) => fs.existsSync(path.join(base, d)));
      put(name + '/outputs/calibration.json', JSON.stringify({ schema: 'calibration/v4', generated_at: 'fixture' }));
      put(name + '/outputs/hypergrowth/full/energy.json', JSON.stringify({ profitable: [{ ...row, ...mark }], unprofitable: [] }));
      put(name + '/outputs/hypergrowth/overview.json', JSON.stringify([{ ...row, ...mark }]));
      const history = () => { const log = console.log; console.log = () => {}; H._setPaths(base); try { return H.run({ date: '2026-12-18' }); } finally { H._setPaths(); console.log = log; } };
      const newcomers = () => N.run({ date: '2026-12-18', overview: path.join(base, 'outputs/hypergrowth/overview.json'), logDir: path.join(base, 'newcomer-log') });
      if (name === 'rule') { history(); newcomers(); assert.deepEqual(left(), ['board-history', 'data-health', 'newcomer-log'], 'the fixture is good for both'); } else {
        for (const f of [history, newcomers]) assert.throws(f, /measuring run is not published/);
        assert.deepEqual(left(), [], 'nothing was written before the refusal');
      }
    }
  });
  check('a run on the figures of today gets neither field', () => {
    const plain = structuredClone(require('./scoring/fixtures/MU.json')), old = S.scoreUniverse([plain], formulas, {}), ranked = S.produceRankings(old, { topN: 5 });
    const rows = Object.values(ranked.full).flatMap((b) => [...b.profitable, ...b.unprofitable]);
    assert.equal(rows.length, 1);
    for (const r of [rows[0], W.mapBoardRow(rows[0], 0)]) assert.ok(!('cycleYears' in r) && !('cycleOpen' in r));
  });
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' FAILED' : 'official-cycle-rows ok'); process.exitCode = failed ? 1 : 0;
})().catch((e) => { console.error(e); process.exitCode = 1; });
