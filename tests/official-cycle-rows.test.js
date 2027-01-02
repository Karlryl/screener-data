'use strict';
// Run standalone: node tests/official-cycle-rows.test.js (exit 0 green, 1 red).
// The cycle deduction in a whole scoring run on official records (W17, method decision of 2026-12-28, point 5): what the threshold is learned on,
// what a row says about a short history, and that a missing pair of years leaves score and rank open (point D).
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
    assert.deepEqual(universe.map((s) => s.meta.ticker).filter((x) => of(x).action !== 'route'), ['OPEN']);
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
  check('the row says how many years were compared', () => {
    const ranked = S.produceRankings(results, { topN: 50, overviewFull: true }), rows = Object.values(ranked.full).flatMap((b) => [...b.profitable, ...b.unprofitable]), row = (x) => rows.find((r) => r.ticker === x);
    assert.deepEqual([row('F0').cycleYears, row('SHORT').cycleYears], [7, 3]);
    assert.ok(row('SHORT').factors.cycle < 1, 'a short history counts with the years it has');
    for (const m of [W.mapBoardRow(row('SHORT'), 0), W.mapOverviewRow(ranked.overviewFull.find((r) => r.ticker === 'SHORT'), 0)]) assert.equal(m.cycleYears, 3);
    assert.doesNotMatch(JSON.stringify([ranked, rows.map((r) => W.mapBoardRow(r, 0))]), /yearPairs|revenueChange|signNewer|signOlder|cycleOpen|CycleHold/, 'the internal chain reached a row');
  });
  const WORDS = 'Rang offen, Zyklusabschlag nicht vollständig belegt.';
  check('an open deduction leaves score and rank open: the firm stands in no ranking, and in the list of the firms without a rank with its board and its proven figures', () => {
    const none = firm('NONE', Array(6).fill([0.8, null, null])); none.yearPairs.noOperatingIncome = Array(6).fill(true);
    const part = firm('PART', [[0.5, 1, -1], [1, -1, 1], [1, null, null], up]);
    const all = [...universe, none, part], held = S.scoreUniverse(all, formulas, {}), ranked = S.produceRankings(held, { topN: 50, overviewFull: true }), e = (x) => held.find((r) => r.ticker === x);
    const shown = JSON.stringify([ranked.branches, ranked.full, ranked.overview, ranked.overviewFull]);
    for (const x of ['OPEN', 'NONE', 'PART']) { assert.ok(!shown.includes(`"${x}"`), x + ' stands in a ranking'); assert.deepEqual([e(x).score, e(x).action, e(x)._factorCycle, e(x).scoreCycleLegacy], [null, 'exclude', undefined, undefined]); }
    assert.deepEqual(ranked.excluded, { 'cycle-year-missing': 2, 'cycle-no-operating-result': 1 });
    const { rows } = require('../scripts/write-excluded-list.js').buildExcludedList(held, all), at = (x) => rows.find((r) => r.ticker === x), board = of('F0').formulaId, track = of('F0').track;
    const facts = (x) => [at(x).reason, at(x).board, at(x).track, at(x).cycleDeductionAtLeast, at(x).rankedOtherwise, at(x).beine[0].reason, at(x).beine[0].reasonText === at(x).reasonText];
    assert.deepEqual(facts('OPEN'), ['cycle-year-missing', board, track, 0, true, 'cycle-year-missing', true]);
    assert.deepEqual(facts('NONE'), ['cycle-no-operating-result', board, track, 0, true, 'cycle-no-operating-result', true]);
    assert.deepEqual(facts('PART'), ['cycle-year-missing', board, track, 0.333, true, 'cycle-year-missing', true]);
    // Three axes of seven give no rank anyway: the open deduction is not what takes it.
    const thin = firm('THIN', [[0.9, 1, -1], [null, -1, 1], [0.9, 1, -1]]), gone = (box, keep) => { for (const [k, v] of Object.entries(box)) if (Array.isArray(v) && !k.endsWith('Ends') && !keep.includes(k)) box[k] = v.map(() => null); };
    gone(thin.timeseries, ['revenueQ']); gone(thin.annual, ['annualRev', 'annualOpInc']); thin.metrics = {};
    const slim = S.scoreUniverse([...universe, thin], formulas, {}).find((r) => r.ticker === 'THIN');
    assert.deepEqual([slim.reason, slim.rankedOtherwise, Number(slim.coverageAxes.split('/')[0]) < 4], ['cycle-year-missing', false, true], slim.coverageAxes);
    assert.equal(at('OPEN').reasonText, WORDS + ' Für mindestens ein Geschäftsjahr fehlt der belegte Vergleich mit dem Jahr davor.');
    assert.equal(at('NONE').reasonText, WORDS + ' Die Firma weist in ihren Jahresberichten kein Betriebsergebnis aus.');
    for (const x of ['OPEN', 'NONE', 'PART']) assert.ok(at(x).revGrowthYoYPct === of('F0').revGrowthYoYPct && Number.isFinite(at(x).revGrowthYoYPct) && at(x).sector && !('score' in at(x)) && !('rank' in at(x)), x);
    assert.deepEqual(require('../scripts/official-export-check.js').differences({ ticker: 'PART', cycleDeductionAtLeast: at('PART').cycleDeductionAtLeast }, { meta: {} }), [], 'the check in front of the publication knows the number');
  });
  check('it leaves after the measuring: every other firm keeps each field of its row, the threshold and the calibration too', () => {
    // The same firm with two years only: decided, and no sample of the threshold either.
    const decided = S.scoreUniverse(universe.map((s) => (s.meta.ticker === 'OPEN' ? firm('OPEN', [up]) : s)), formulas, {});
    assert.equal(decided.find((r) => r.ticker === 'OPEN').action, 'route');
    for (const r of results) if (r.ticker !== 'OPEN') assert.deepEqual(r, decided.find((d) => d.ticker === r.ticker), r.ticker);
    assert.deepEqual(results.calibration, decided.calibration);
  });
  check('a ranking that does not use the deduction keeps the firm: the route of the Rule of 40 knows no open cycle', () => {
    const was = process.env.W17_OFFICIAL_ONLY; process.env.W17_OFFICIAL_ONLY = '1';
    try { assert.equal(S.routeEntry(universe.find((s) => s.meta.ticker === 'OPEN'), formulas).action, 'route'); } finally { if (was === undefined) delete process.env.W17_OFFICIAL_ONLY; else process.env.W17_OFFICIAL_ONLY = was; }
  });
  check('the file of the open firms: all three passes, the mark of a measuring run, nothing on the figures of today', () => {
    const { writeCycleOpen } = require('../src/scoring/run-screener.js'), dir = path.join(TMP, 'hypergrowth'), file = path.join(dir, 'w21', 'cycle-open.json'), was = process.env.W17_OFFICIAL_ONLY;
    try {
      process.env.W17_OFFICIAL_ONLY = '1'; writeCycleOpen(dir, { hypergrowth: results, quality: null, smallcap: [] });
      const got = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.deepEqual(got, { boards: { hypergrowth: [{ ticker: 'OPEN', name: of('OPEN').name, board: of('F0').formulaId, track: of('F0').track, reason: 'cycle-year-missing', cycleDeductionAtLeast: 0, rankedOtherwise: true }], quality: null, smallcap: [] } });
      delete process.env.W17_OFFICIAL_ONLY; writeCycleOpen(dir, { hypergrowth: results }); assert.ok(!fs.existsSync(file));
    } finally { if (was === undefined) delete process.env.W17_OFFICIAL_ONLY; else process.env.W17_OFFICIAL_ONLY = was; }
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
    assert.ok(rows.length === universe.length - 1 && rows.every((r) => r.measuredCycleYears === 17));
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
    for (const r of [rows[0], W.mapBoardRow(rows[0], 0)]) assert.ok(!('cycleYears' in r));
  });
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' FAILED' : 'official-cycle-rows ok'); process.exitCode = failed ? 1 : 0;
})().catch((e) => { console.error(e); process.exitCode = 1; });
