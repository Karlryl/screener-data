'use strict';
// 30.12.2026: the rules main brought up to Tag 1708 and the switch "official company figures only" (W17_SWITCH). A verdict on a vendor figure must
// not touch an official one; a verdict from the filings (three-year growth) and one on a price or an estimate (52-week high and forward P/E after a split) act in both modes.
// The tests run with the switch on; "off" asks a second process for the same tables and compares them with main's files.
process.env.RUN_DATE_UTC = '2026-12-30'; process.env.W17_OFFICIAL_ONLY = '1'; process.env.W17_OFFICIAL_AS_OF = '2026-12-29';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawnSync } = require('node:child_process');
const store = require('../lib/price-history-store.js');
const guard = require('../lib/market-cap-guard.js');
const R = require('../lib/refuted-figures.js');
const { splitBasisGaps, splitGapKey } = require('../lib/split-basis.js');
const { HIGH_CONTRADICTED, HIGH_OLDER } = require('../lib/high52-check.js');
const { build, buildUniverse } = require('../scripts/write-filter-universe.js');
const { contradictions } = require('../scripts/official-export-check.js');
const { steps } = require('../scripts/old-sources-files.js');
const { isBusinessDay } = require('../lib/filing-deadlines.js');
const { isIndexDay } = require('../lib/sec-daily-index.js');
const FILED = require('../configs/refuted-figures.json'), HAND = require('../configs/share-count-hand-table.json');

const VENDOR = /yahoo|anbieter|lieferant/i, AT = '2026-12-30T10:57:49.210Z', JPY = 0.006144507, ROOT = path.join(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'w17-main-1230-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));

test('the tables of vendor figures are empty with the switch on; off they are the whole tables of main', () => {
  assert.equal(R.TABLE.rows.length, 0); assert.ok(FILED.rows.length > 0); assert.equal(Object.keys(guard.table).length, 0); assert.equal(Object.keys(guard.holds).length, 0);
  assert.deepEqual(R.TABLE.growth, FILED.growth); assert.ok(FILED.growth.length > 0);
  const env = { ...process.env }; delete env.W17_OFFICIAL_ONLY; delete env.W17_OFFICIAL_AS_OF;
  const ask = "const g = require('./lib/market-cap-guard.js'), s = require('./lib/split-basis.js'), t = require('./lib/refuted-figures.js').TABLE;" +
    "const old = Object.keys(g.table).filter((k) => g.table[k].oldBasisHigh !== undefined);" +
    "const x = { meta: { ticker: 'HRIBF', tradingFxRateApplied: 1 }, price: { regularMarketPrice: 26 }, marketCap: { regularMarketTime: '2026-12-29T21:00:00.000Z' }, metrics: Object.fromEntries(['fiftyTwoWeekHigh', 'pe', 'forwardPE', 'dividendYield'].map((k) => [k, { value: 166.67, asOf: '2026-12-30T10:00:00.000Z' }])) };" +
    "console.log(JSON.stringify({ rows: t.rows, growth: t.growth, old, splits: Object.keys(g.splits), same: old.every((k) => g.table[k] === g.splits[k]), gaps: s.splitBasisGaps(x), holds: Object.keys(g.holds).length }));";
  const r = spawnSync(process.execPath, ['-e', ask], { cwd: ROOT, env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr);
  const off = JSON.parse(r.stdout);
  assert.deepEqual(off.rows, FILED.rows); assert.deepEqual(off.growth, FILED.growth); assert.ok(off.holds > 0);
  assert.deepEqual(off.splits, off.old); assert.ok(off.same && off.old.length > 0, 'the split rule reads the rows it reads on main');
  assert.deepEqual(Object.keys(off.gaps).sort(), ['d52', 'dy', 'fpe', 'pe', 'sales']); assert.match(off.gaps.d52, /weil das Hoch von Yahoo noch für die Aktie /);
});

test('three-year growth the filings refute is empty in an official row too; every sentence is known to the barrier and names no vendor', () => {
  const row = (r, t, table) => {
    const all = R.TABLE.growth; if (table) R.TABLE.growth = table;
    const y = Number(r.newest.end.slice(0, 4)), ends = [r.newest.end, (y - 1) + r.newest.end.slice(4), (y - 2) + r.newest.end.slice(4), r.oldest.end];
    try {
      return buildUniverse({ snapshots: [{ meta: { ticker: t, name: t }, metrics: {}, timeseries: {}, annual: { annualRev: [r.newest.revenue, r.newest.revenue, r.newest.revenue, r.oldest.revenue].map((value) => ({ value })), annualRevEnds: ends } }],
        excluded: new Map([[t, ['test']]]), generatedAt: AT }).rows[0];
    } finally { R.TABLE.growth = all; }
  };
  for (const r of FILED.growth) {
    assert.doesNotMatch(r.reason, VENDOR);
    assert.deepEqual(contradictions({ aus: [r.reason] }, {}, []), [], r.caseId + ': the barrier takes the sentence beside an empty field');
    assert.deepEqual(contradictions({ aus: [r.reason], g3: 1 }, {}, []).map((e) => e.field), ['g3'], r.caseId + ': and refuses it beside a figure');
  }
  const r = FILED.growth.find((x) => x.listings.includes('CPRI')), held = row(r, 'CPRI'), free = row(r, 'CPRI', []);
  assert.deepEqual([held.g3, held.g3b, held.aus.includes(r.reason)], [undefined, undefined, true], 'no period is named for an empty growth');
  assert.ok(Number.isFinite(free.g3)); assert.equal(free.g3b, r.newest.end);
});

test('a split withholds the old high and the forward P/E of an official row and nothing else, in words without the vendor', () => {
  for (const t of Object.keys(guard.splits)) {
    const hand = HAND[t], s = { meta: { ticker: t, tradingFxRateApplied: 1 }, price: { regularMarketPrice: hand.maxQuote / 2 }, marketCap: { regularMarketTime: '2026-12-30T06:00:00.000Z' },
      metrics: Object.fromEntries(['fiftyTwoWeekHigh', 'pe', 'forwardPE', 'dividendYield'].map((k) => [k, { value: hand.oldBasisHigh, asOf: '2026-12-30T10:00:00.000Z' }])) };
    const gaps = splitBasisGaps(s); assert.deepEqual(Object.keys(gaps).sort(), ['d52', 'fpe'], t);
    assert.doesNotMatch(gaps.d52, VENDOR); assert.match(gaps.d52, /^Abstand zum 52-Wochen-Hoch wird nicht gezeigt, weil das gespeicherte Hoch noch für die Aktie vor der Änderung der Aktienzahl vom /);
    assert.doesNotMatch(gaps.fpe, VENDOR); assert.match(gaps.fpe, /^Forward P\/E wird nicht gezeigt, weil nicht belegt ist, dass die Quelle der Schätzungen die Beträge je Aktie auf die neue Aktienzahl vom [\d.]+ umgerechnet hat\.$/);
    for (const [key, value] of [['d52', -80], ['fpe', 20]]) {
      assert.equal(splitGapKey(gaps[key]), key, 'the validator knows the sentence');
      assert.deepEqual(contradictions({ aus: [gaps[key]] }, {}, []), []); assert.deepEqual(contradictions({ aus: [gaps[key]], [key]: value }, {}, []).map((e) => e.field), [key]);
    }
  }
  assert.ok(Object.keys(guard.splits).length > 0);
});

test('forward P/E after a split, share in Tokyo and its US lines: empty with its reason in both modes, the P/E only with the switch off', () => {
  const row = (t, asOf) => {
    const s = { meta: { ticker: t, name: t, tradingFxRateApplied: 1 }, price: { regularMarketPrice: HAND[t].maxQuote / 2 }, marketCap: { value: null, regularMarketTime: '2026-12-30T06:00:00.000Z' },
      metrics: { pe: { value: 17.7, asOf }, forwardPE: { value: 21.4, asOf } }, timeseries: {}, annual: {} };
    const feed = buildUniverse({ snapshots: [s], excluded: new Map([[t, ['test']]]), generatedAt: AT }), r = feed.rows[0];
    return [r.pe, r.fpe, r.aus.map(splitGapKey).filter(Boolean).sort(), r.aus.find((a) => splitGapKey(a) === 'fpe')];
  };
  const BEFORE = '2026-12-22T12:00:00.000Z', AFTER = '2026-12-30T10:00:00.000Z';
  try {
    for (const t of ['6856.T', 'HRIBF', 'MSLOF', 'HTCMF']) for (const on of ['1', '0']) {
      process.env.W17_OFFICIAL_ONLY = on;
      const [pe, fpe, keys, reason] = row(t, AFTER), at = `${t}, switch ${on}`;
      assert.deepEqual([pe, fpe, keys], on === '1' ? [17.7, undefined, ['fpe']] : [undefined, undefined, ['fpe', 'pe']], at);
      assert.equal(VENDOR.test(reason), on === '0', at);
      assert.deepEqual(row(t, BEFORE).slice(0, 3), [17.7, 21.4, []], at + ': pulled before the split, old by old');
    }
  } finally { process.env.W17_OFFICIAL_ONLY = '1'; }
});

test('listings with name and price only: the split rule knows their rate, and the check of the high reads the closes of the current run', () => {
  const [snapshotsDir, namesDir, v1Dir, before, today] = ['snapshots', 'names', 'v1', 'before', 'today'].map((d) => path.join(temp, d));
  for (const d of [snapshotsDir, namesDir, path.join(v1Dir, 'full')]) fs.mkdirSync(d, { recursive: true });
  const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
  const line = (t, { price, high, fx = 1, ccy = 'USD', time, asOf }) => write(path.join(namesDir, t + '.json'), { meta: { ticker: t, name: 'Firm ' + t, tradingCurrency: ccy, tradingCurrencyOriginal: ccy, reportingCurrency: 'USD', reportingCurrencyOriginal: ccy,
    fxConverted: true, tradingFxRateApplied: fx, fxRateApplied: fx, asOf: AT }, price: { regularMarketPrice: price * fx, currencyUnit: 'USD' }, marketCap: { value: 1e9, regularMarketTime: time },
    metrics: { fiftyTwoWeekHigh: { value: high * fx, asOf }, pe: { value: 17, asOf } }, annual: {}, timeseries: {} });
  line('6856.T', { price: 4038, high: 30100, fx: JPY, ccy: 'JPY', time: '2026-12-30T06:30:00.000Z', asOf: '2026-12-22T12:00:00.000Z' }); // new price, old high
  line('9104.T', { price: 7130, high: 7704, fx: JPY, ccy: 'JPY', time: '2026-12-28T06:30:00.000Z', asOf: '2026-12-22T12:00:00.000Z' }); // both old: only the rate shows it
  line('FEIM', { price: 93.31, high: 89.76, time: '2026-12-28T21:00:00.000Z', asOf: '2026-12-11T18:46:00.891Z' });
  const names = ['6856.T', '9104.T', 'FEIM'], header = { schema: 'findash-export/v1', generated_at: AT, generatedFromSnapshots: 0 };
  write(path.join(temp, 'watchlist.json'), names.map((ticker) => ({ ticker })));
  write(path.join(v1Dir, 'index.json'), { ...header, branches: ['energy'] }); write(path.join(v1Dir, 'full', 'energy.json'), { ...header, profitable: [], unprofitable: [] }); write(path.join(v1Dir, 'excluded.json'), { ...header, rows: [] });
  const closes = [['2026-12-11', 80.32], ['2026-12-14', 83.77], ['2026-12-15', 85.61], ['2026-12-16', 88.4], ['2026-12-17', 95.67], ['2026-12-18', 102.79], ['2026-12-21', 104.42],
    ['2026-12-22', 99.88], ['2026-12-23', 100.14], ['2026-12-24', 96.79], ['2026-12-28', 93.31]].map(([date, close]) => ({ date, close }));
  store.saveAll(before, { FEIM: closes.slice(0, -1) }); store.saveAll(today, { FEIM: closes });
  const rows = (highPricesDir) => Object.fromEntries(build({ snapshotsDir, namesDir, v1Dir, watchlistFile: path.join(temp, 'watchlist.json'), athFile: path.join(temp, 'none.json'), pricesDir: before, highPricesDir }).feed.rows.map((r) => [r.t, r]));
  const now = rows(today);
  assert.equal(now['6856.T'].d52, undefined); assert.ok(now['6856.T'].aus.some((a) => splitGapKey(a) === 'd52'));
  assert.equal(now['9104.T'].d52, -7.45, 'price and high are both per old share'); assert.ok(!now['9104.T'].aus.some(splitGapKey));
  assert.equal(now.FEIM.d52, undefined); assert.ok(now.FEIM.aus.includes(HIGH_CONTRADICTED));
  assert.ok(!now.FEIM.aus.includes(HIGH_OLDER), 'one reason, the stronger one');
  const old = rows(before).FEIM; // the store of the run before leaves that rule silent; the 0 % beside a high older than its price stays out all the same
  assert.deepEqual([old.d52, old.aus.includes(HIGH_CONTRADICTED), old.aus.includes(HIGH_OLDER)], [undefined, false, true]);
  for (const r of Object.values(now)) { assert.equal(r.pe, undefined); for (const a of r.aus) assert.doesNotMatch(a, VENDOR); }
});

test('no 0 % distance to a high older than its price, with the switch on and off; a high fetched after the price keeps it', () => {
  const row = (price, asOf) => buildUniverse({ snapshots: [{ meta: { ticker: 'HIGH', name: 'HIGH', tradingFxRateApplied: 1 }, price: { regularMarketPrice: price }, marketCap: { value: null, regularMarketTime: '2026-12-29T21:00:00.000Z' },
    metrics: { fiftyTwoWeekHigh: { value: 100, asOf } }, timeseries: {}, annual: {} }], excluded: new Map([['HIGH', ['test']]]), generatedAt: AT }).rows[0];
  const OLD = '2026-12-11T18:00:00.000Z', NEW = '2026-12-30T10:00:00.000Z';
  try {
    for (const on of ['1', '0']) {
      process.env.W17_OFFICIAL_ONLY = on;
      for (const price of [100, 104]) { const r = row(price, OLD); assert.deepEqual([r.d52, r.aus.includes(HIGH_OLDER)], [undefined, true], on + ' ' + price); }
      const fresh = row(100, NEW), below = row(90, OLD); assert.deepEqual([fresh.d52, fresh.aus.includes(HIGH_OLDER), below.d52, below.aus.includes(HIGH_OLDER)], [0, false, -10, false], on);
    }
  } finally { process.env.W17_OFFICIAL_ONLY = '1'; }
  assert.doesNotMatch(HIGH_OLDER, VENDOR); assert.deepEqual(contradictions({ aus: [HIGH_OLDER] }, {}, []), []);
  assert.deepEqual(contradictions({ aus: [HIGH_OLDER], d52: 0 }, {}, []).map((e) => e.field), ['d52'], 'the barrier refuses the figure beside the sentence');
});

test('the side files of the old sources take the two price stores as the daily run does', () => {
  const filter = steps('today').find(([script]) => script === 'scripts/write-filter-universe.js');
  assert.deepEqual(filter, ['scripts/write-filter-universe.js'], '--prices-dir would switch off FINDASH_PRICES_DIR for the check of the high');
});

test('one calendar of EDGAR closures: the daily index and the filing deadlines agree on every day of the listed years', () => {
  assert.equal(isBusinessDay('2026-12-24'), false); assert.equal(isIndexDay('2026-12-24'), false);
  const years = Object.keys(require('../configs/edgar-holidays.json').years), differ = [];
  for (const y of years) for (let t = Date.UTC(+y, 0, 1); t < Date.UTC(+y + 1, 0, 1); t += 864e5) { const d = new Date(t).toISOString().slice(0, 10); if (isBusinessDay(d) !== isIndexDay(d)) differ.push(d); }
  assert.deepEqual(differ, []); assert.ok(years.length >= 2);
});
