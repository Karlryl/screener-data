'use strict';
/**
 * A filled close (filledFrom in prices/<run day>.json, see lastSessionClose in pull-historical-prices.js) is Yahoo's quote,
 * not its close, so it never raises an all-time high; neither does a leftover of an older fetch. Only closes proven by the
 * run's own daily file do (ownCloses in scripts/update-ath-state.js); above the high, anything else empties the display.
 * Every named sequence runs through the real chain with real files: pull function, shard merge, daily file, price store,
 * updater, both export readers; the last test walks every order of three runs through the same functions without files.
 * Not healed here, as without any fill: a day Yahoo empties, and an old high after a dividend. Hermetic, synthetic answers.
 * Run: node tests/ath-filled-close.test.js
 * Break-once: --prove-red=<entry of BREAKS> removes that one rule from the source under test and must turn the file red.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const store = require('../lib/price-history-store.js');
const { mergeAusschnitte } = require('../scripts/merge-price-shards.js');

const ROOT = path.join(__dirname, '..');
const UPDATER = path.join(ROOT, 'scripts', 'update-ath-state.js');
const PULL = path.join(ROOT, 'pull-historical-prices.js');
const EXPORT = path.join(ROOT, 'scripts', 'write-findash-export.js');
const BROKEN = (process.argv.find(a => a.startsWith('--prove-red=')) || '').slice('--prove-red='.length);
const BREAKS = {
  filled: [UPDATER, ' && !(row.filledFrom && b.date === row.asOf)', ''],
  leftover: [UPDATER, 'b.date >= row.fetchedFrom && ', ''],
  'fetched-from': [PULL, ', fetchedFrom: merged.minFetched', ''],
  'fetched-from-valid': [UPDATER, ' || !ISO_DAY.test(row.fetchedFrom)', ''],
  'no-row': [UPDATER, 'isOwn || (() => false)', 'isOwn || (() => true)'],
  'old-row': [UPDATER, ' || row.pulledOn !== runDay', ''],
  'other-store': [UPDATER, ' || newest.date !== row.asOf || newest.close !== row.close', ''],
  open: [UPDATER, 'out.openHigh = true;', ';'],
  'open-ends': [UPDATER, 'delete out.openHigh;', ''],
  'open-display': [UPDATER, 'entry.openHigh || ', ''],
  'positive-distance': [UPDATER, ' || entry.lastClose > entry.ath', ''],
  'run-day': [UPDATER, 'process.env.RUN_DATE_UTC || day', 'day'],
  'not-an-object': [UPDATER, "if (!isJsonObject(daily)) throw new Error('kein JSON-Objekt');", ''],
  'nothing-proven': [UPDATER, 'if (!proven) console.log', 'if (false) console.log'],
};
assert.ok(!BROKEN || BREAKS[BROKEN], `unknown break: ${BROKEN}`);
function load(file) {
  let source = fs.readFileSync(file, 'utf8').replace(/^#!/, '//');
  if (BROKEN && BREAKS[BROKEN][0] === file) {
    const [, from, to] = BREAKS[BROKEN];
    assert.equal(source.split(from).length, 2, `break anchor not unique: ${from}`);
    source = source.replace(from, () => to);
  }
  const m = new Module(file, module);
  Object.assign(m, { filename: file, paths: Module._nodeModulePaths(path.dirname(file)), loaded: true });
  m._compile(source, file);
  require.cache[file] = m; // the export readers require the updater: they must get the one under test
  return m.exports;
}
const upd = load(UPDATER), pull = load(PULL);
const { buildUniverse } = require('../scripts/write-filter-universe.js');

const REF = '2026-11-02', D21 = '2026-12-21', D22 = '2026-12-22', D23 = '2026-12-23', D24 = '2026-12-24', OLD = '2026-03-02';
const ENTRY = Object.freeze({ ath: 105, athDate: OLD, refDate: REF, refClose: 90, lastClose: 100, lastDate: D21, needsReseed: false, seededAt: '2026-11-20' });
const NOW = Date.parse('2026-12-31T12:00:00Z');

/**
 * One chart answer in Yahoo's form. closes: day -> close, or {fill: price} for a newest bar without a close whose quote is price.
 * opts: from = first delivered day, factor = back-adjustment of adjclose, events = Yahoo's events.
 */
function answer(closes, { from = REF, factor = 1, events } = {}) {
  const all = Object.entries({ [REF]: 90, [D21]: 100, ...closes }).filter(([day]) => day >= from).sort(([a], [b]) => (a < b ? -1 : 1));
  const [newest, last] = all[all.length - 1];
  const quotes = all.map(([day, c]) => {
    const date = new Date(day + 'T14:30:00Z');
    return typeof c === 'object' ? { date, close: null, adjclose: null, low: c.fill * 0.95, high: c.fill * 1.05, volume: 900 }
      : { date, close: c, adjclose: c * factor, low: c * 0.95, high: c * 1.05, volume: 900 };
  });
  return { quotes, ...(events && { events }), meta: { gmtoffset: -18000, currency: 'USD', regularMarketPrice: typeof last === 'object' ? last.fill : last,
    regularMarketTime: new Date(newest + 'T21:00:01Z'),
    currentTradingPeriod: { regular: { start: new Date('2026-12-30T14:30:00Z'), end: new Date('2026-12-30T21:00:00Z') } } } };
}

/** Pull function and merge of one run. @returns {{series: object[], daily: object}} the store series and the daily file. */
async function fetchRun(series, chart, runDay) {
  let got = null;
  const now = Date.now;
  try { Date.now = () => NOW; got = await pull.fetchAndMergeSeries('SYN', series, async () => { if (!chart) throw new Error('fetch failed'); return chart; }); }
  catch (e) { if (chart) throw e; }
  finally { Date.now = now; }
  const { merged } = mergeAusschnitte({ 0: got ? { SYN: pull.dailyRow(got, runDay) } : {}, 1: {} });
  return { series: got ? got.arr : series, daily: merged };
}

/** Runs the steps through real files. A step is [chart answer or null, options]; expected is [ath, athDate, distance or reason]. */
async function chain(entry, steps) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ath-chain-')), prices = path.join(dir, 'prices'), stateFile = path.join(dir, 'ath-state.json');
  const env = { ...process.env }, log = console.log, seen = [];
  let series = [{ date: REF, close: 90 }, { date: D21, close: 100 }], lastDaily = {};
  try {
    fs.writeFileSync(stateFile, JSON.stringify({ entries: { SYN: entry } }));
    for (const [i, [chart, expected, { damage, fakeRow } = {}]] of steps.entries()) {
      const runDay = `2027-01-0${i + 1}`, file = path.join(prices, runDay + '.json'), printed = [];
      let daily;
      ({ series, daily } = await fetchRun(series, chart, runDay));
      store.saveAll(prices, { SYN: series });
      if (fakeRow) daily.SYN = fakeRow({ ...daily.SYN }, lastDaily.SYN);
      if (damage === undefined) fs.writeFileSync(file, JSON.stringify(daily));
      else if (damage !== 'missing') fs.writeFileSync(file, damage);
      lastDaily = daily;
      Object.assign(process.env, { RUN_DATE_UTC: runDay, FINDASH_ATH_STATE: stateFile, FINDASH_PRICES_DIR: prices });
      try { console.log = l => printed.push(String(l)); upd.runUpdateAthState(stateFile, prices, { today: () => '2027-02-01' }); } finally { console.log = log; }
      const state = JSON.parse(fs.readFileSync(stateFile, 'utf8')).entries.SYN, row = load(EXPORT).athUndKurs('SYN');
      const where = `step ${i + 1}: ${JSON.stringify(state)}`;
      assert.deepEqual([state.ath, state.athDate, row.ath ? row.ath.distancePct : row.athReason], expected, where);
      assert.equal(universeAth(state), row.ath ? row.ath.distancePct : undefined, 'filter feed, ' + where);
      seen.push({ state, printed });
    }
    return seen;
  } finally {
    for (const k of ['RUN_DATE_UTC', 'FINDASH_ATH_STATE', 'FINDASH_PRICES_DIR']) if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k];
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
function universeAth(entry) {
  const at = '2026-12-31T12:00:00Z';
  const snapshot = { meta: { ticker: 'SYN', asOf: at, fundamentalsAsOf: at, country: 'United States', exchangeName: 'NasdaqGS', tradingCurrency: 'USD', reportingCurrency: 'USD' },
    price: { regularMarketPrice: 100 }, marketCap: { value: null }, metrics: {}, annual: {}, timeseries: {} };
  return buildUniverse({ snapshots: [snapshot], excluded: new Map([['SYN', ['non-us']]]), athEntries: { SYN: entry }, generatedAt: at }).rows[0].ath;
}

const EMPTY = 'entry-incomplete';
const fill = answer({ [D22]: { fill: 110 } }), HIDDEN = [105, OLD, EMPTY];
const dividend = { factor: 0.98, events: { dividends: [{ date: new Date(D23 + 'T14:30:00Z'), amount: 2.2 }] } };
const split = { factor: 0.1, events: { splits: [{ date: new Date(D23 + 'T14:30:00Z'), numerator: 10, denominator: 1 }] } };
const own = 107.8; // 110 on the basis after the 2 % dividend
const SEQUENCES = {
  'filled 110, own close 108': [[fill, HIDDEN], [answer({ [D22]: 108 }), [108, D22, 0]]],
  'filled 110, own close 111': [[fill, HIDDEN], [answer({ [D22]: 111 }), [111, D22, 0]]],
  'filled 110, the same own close, corrected later': [[fill, HIDDEN], [answer({ [D22]: 110 }), [110, D22, 0]], [answer({ [D22]: 108 }), [110, D22, -1.8]]],
  'filled 110, own close below the high': [[fill, HIDDEN], [answer({ [D22]: 104 }), [105, OLD, -1]]],
  'filled below the high': [[answer({ [D22]: { fill: 104 } }), [105, OLD, -1]], [answer({ [D22]: 103 }), [105, OLD, -1.9]]],
  'the day is gone for three runs, then comes': [[fill, HIDDEN], ...Array(3).fill([answer({ [D23]: 100 }), [105, OLD, -4.8]]), [answer({ [D22]: 108, [D23]: 100 }), [108, D22, -7.4]]],
  'a confirmed 109 in between, later gone (R2-B1)': [[fill, HIDDEN], [answer({ [D23]: 109 }), [109, D23, 0]], [answer({ [D22]: 104, [D24]: 100 }), [109, D23, -8.3]]],
  'an equal own high in between (R2-B1)': [[fill, HIDDEN], [answer({ [D22]: 110, [D23]: 110 }), [110, D22, 0]], [answer({ [D22]: 108, [D24]: 100 }), [110, D22, -9.1]]],
  'the same day filled twice': [[fill, HIDDEN], [answer({ [D22]: { fill: 112 } }), HIDDEN], [answer({ [D22]: 108 }), [108, D22, 0]]],
  'two fills in a row, own closes together': [[fill, HIDDEN], [answer({ [D23]: { fill: 115 } }), HIDDEN], [answer({ [D22]: 108, [D23]: 101 }), [108, D22, -6.5]]],
  'two fills in a row, the older own close first': [[fill, HIDDEN], [answer({ [D22]: 108, [D23]: { fill: 115 } }), [108, D22, EMPTY]], [answer({ [D22]: 108, [D23]: 116 }), [116, D23, 0]]],
  'a fill below a new own high': [[answer({ [D22]: 109, [D23]: { fill: 107 } }), [109, D22, -1.8]], [answer({ [D22]: 109, [D23]: 106 }), [109, D22, -2.8]]],
  'failed fetch the day after, no row': [[fill, HIDDEN], [null, HIDDEN], [answer({ [D22]: 108 }), [108, D22, 0]]],
  'failed fetch the day after, the old row still there': [[answer({ [D22]: 100 }), [105, OLD, -4.8]], [fill, HIDDEN],
    [null, HIDDEN, { fakeRow: (_, before) => { const { filledFrom, ...row } = before; return row; } }], [answer({ [D22]: 108 }), [108, D22, 0]]],
  'answer starting after the filled day': [[fill, HIDDEN], [answer({ [D23]: 107 }, { from: D23 }), [107, D23, EMPTY]], [answer({ [D22]: 108, [D23]: 107 }), [108, D22, -0.9]]],
  'dividend after the fill': [[fill, HIDDEN], [answer({ [D22]: 110, [D23]: 109 }, dividend), [own, D22, -0.9]]],
  'split after the fill': [[fill, HIDDEN], [answer({ [D22]: 108, [D23]: 100 }, split), [105, OLD, 'reseed-needed']]],
  'row without a first delivered day': [[fill, HIDDEN, { fakeRow: ({ filledFrom, ...row }) => ({ ...row, fetchedFrom: '' }) }], [answer({ [D22]: 108 }), [108, D22, 0]]],
  'row of another close than the store': [[fill, HIDDEN, { fakeRow: ({ filledFrom, ...row }) => ({ ...row, close: 109 }) }], [answer({ [D22]: 108 }), [108, D22, 0]]],
};
for (const [name, steps] of Object.entries(SEQUENCES)) test(name, () => chain(ENTRY, steps));

for (const damage of ['missing', '{', '[]', 'null', '{}']) {
  test(`daily file ${damage} at the fill or at the own close (R2-B2)`, async () => {
    const later = [answer({ [D22]: 108 }), [108, D22, 0]];
    const [bad, good] = await chain(ENTRY, [[fill, HIDDEN, { damage }], later]);
    const warnings = seen => seen.printed.filter(l => l.startsWith('::warning::[ath] ') && !l.includes('\n'));
    // {} is a readable file: only the second warning, that no row proves a fetch.
    assert.deepEqual(warnings(bad).map(l => l.split(' ')[1]), damage === '{}' ? ['Keine'] : ['Tagesdatei', 'Keine'], bad.printed.join('\n'));
    assert.deepEqual(warnings(good), []);
    await chain(ENTRY, [[answer({ [D22]: 108 }), HIDDEN, { damage }], later]);
  });
}

test('an old high from before a dividend moves as it does without any fill (R2-B3, the split guard is unchanged)', async () => {
  const entry = { ...ENTRY, ath: 109 }, after = answer({ [D22]: 110 }, dividend);
  const [, a] = await chain(entry, [[fill, [109, OLD, EMPTY]], [after, [109, OLD, -1.1]]]);
  const [b] = await chain(entry, [[after, [109, OLD, -1.1]]]);
  assert.equal(JSON.stringify(a.state), JSON.stringify(b.state));
});

test('without a fill the entry is byte for byte the one of the plain loop, and nothing stays behind after a fill', async () => {
  const closes = answer({ [D22]: 108, [D23]: 106 }), plain = JSON.stringify({ ...ENTRY, ath: 108, athDate: D22, lastClose: 106, lastDate: D23 });
  assert.equal(JSON.stringify((await chain(ENTRY, [[closes, [108, D22, -1.9]]]))[0].state), plain);
  assert.equal(JSON.stringify((await chain(ENTRY, [[fill, HIDDEN], [closes, [108, D22, -1.9]]]))[1].state), plain);
});

test('no display above 0 %, whatever wrote the entry', () => {
  const entry = { ...ENTRY, lastClose: 106 };
  assert.equal(upd.displayFor(entry), null);
  assert.equal(upd.athReasonFor(entry), EMPTY);
  assert.equal(upd.displayFor({ ...entry, lastClose: 105 }).distancePct, 0);
});

// Every order of three runs over what 22.12. and 23.12. can be and what can happen to the daily file (18 steps, 5,832 orders):
// a shown distance rests on the seeded high or on a close Yahoo itself sent for that day, on none lower than the highest
// proven one or than any close still in the store, and is never above 0 %.
test('every order of three runs: the right number or empty', async () => {
  const kinds = [];
  for (const d22 of [undefined, 108, 111]) for (const d23 of [undefined, 107, { fill: 115 }]) kinds.push({ [D22]: d22, [D23]: d23 });
  kinds.push({ [D22]: { fill: 110 } });
  const steps = [];
  for (const k of kinds) { const closes = Object.fromEntries(Object.entries(k).filter(([, c]) => c !== undefined)); steps.push({ closes, chart: answer(closes) }); }
  for (const i of [3, 5, 7, 9]) steps.push({ ...steps[i], lost: true });
  for (const i of [1, 2, 4]) steps.push({ closes: steps[i].closes, chart: answer(steps[i].closes, { from: D23 }), partial: true });
  steps.push({ closes: {}, chart: null });
  assert.equal(steps.length, 18);
  let shown = 0, empty = 0;
  const walk = async (entry, series, sent, proven, depth) => {
    for (const s of steps) {
      const run = await fetchRun(series, s.chart, D24), wasSent = new Set(sent);
      for (const [day, c] of Object.entries(s.closes)) if (typeof c === 'number') wasSent.add(day + ' ' + c);
      const isOwn = upd.ownCloses(s.lost ? undefined : run.daily.SYN, run.series, D24);
      const next = upd.advanceEntry(entry, run.series, isOwn || (() => false));
      const high = Math.max(proven, ...(s.lost || !s.chart ? [] : Object.entries(s.closes).filter(([day, c]) => typeof c === 'number' && !(s.partial && day < D23)).map(([, c]) => c)));
      const d = upd.displayFor(next);
      if (d) {
        shown++;
        assert.ok(d.distancePct <= 0 && next.ath === high && next.ath >= Math.max(...run.series.map(b => b.close)), JSON.stringify([next, high, run.series]));
        assert.ok(next.athDate === OLD ? next.ath === 105 : wasSent.has(next.athDate + ' ' + next.ath), JSON.stringify(next));
      } else empty++;
      if (depth > 1) await walk(next, run.series, wasSent, high, depth - 1);
    }
  };
  await walk(ENTRY, [{ date: REF, close: 90 }, { date: D21, close: 100 }], new Set(), 105, 3);
  assert.equal(shown + empty, 18 + 18 ** 2 + 18 ** 3);
  assert.ok(shown > 2000 && empty > 1000, `${shown} shown, ${empty} empty`);
});
