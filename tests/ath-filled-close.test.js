'use strict';
/**
 * A filled close (filledFrom in prices/<run day>.json, see lastSessionClose in pull-historical-prices.js) may raise the
 * all-time high, but must not leave a wrong high behind once Yahoo sends its own close for that day (23.12.2026:
 * 110 filled, own close 108, the display stayed at -1.8 % instead of 0 %). Hermetic, synthetic series.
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

const UPDATER = path.join(__dirname, '..', 'scripts', 'update-ath-state.js');
const BROKEN = (process.argv.find(a => a.startsWith('--prove-red=')) || '').slice('--prove-red='.length);
const BREAKS = {
  remember: ['if (b.date === filledDay) out.beforeFilled', 'if (false) out.beforeFilled'],
  'take-back': ['while (!out.needsReseed && out.beforeFilled) {', 'while (false) {'],
  'same-close': ['if (!bar || bar.close === out.ath) break;', 'if (!bar) break;'],
  'day-gone': ['if (!bar || bar.close === out.ath) break;', 'if (bar && bar.close === out.ath) break;'],
  split: ['while (!out.needsReseed && out.beforeFilled) {', 'while (out.beforeFilled) {'],
  'own-high': ['else delete out.beforeFilled;', ''],
  'two-days': ['...(beforeFilled ? { beforeFilled } : {})', ''],
  'only-marked': ['row && row.filledFrom', 'row'],
  'run-day': ['process.env.RUN_DATE_UTC || day', 'day'],
};
assert.ok(!BROKEN || BREAKS[BROKEN], `unknown break: ${BROKEN}`);
const upd = (() => {
  let source = fs.readFileSync(UPDATER, 'utf8');
  if (BROKEN) {
    const [from, to] = BREAKS[BROKEN];
    assert.equal(source.split(from).length, 2, `break anchor not unique: ${from}`);
    source = source.replace(from, () => to);
  }
  const m = new Module(UPDATER, module);
  Object.assign(m, { filename: UPDATER, paths: Module._nodeModulePaths(path.dirname(UPDATER)) });
  m._compile(source, UPDATER);
  return m.exports;
})();

const D21 = '2026-12-21', D22 = '2026-12-22', D23 = '2026-12-23', D24 = '2026-12-24';
const ENTRY = Object.freeze({ ath: 105, athDate: '2026-03-02', refDate: '2026-11-02', refClose: 90, lastClose: 100, lastDate: D21, needsReseed: false, seededAt: '2026-11-20' });
const series = (days, ref = 90) => [{ date: '2026-11-02', close: ref }, { date: D21, close: 100 }, ...Object.entries(days).map(([date, close]) => ({ date, close }))];
const high = e => [e.ath, e.athDate, e.beforeFilled];
const filled = upd.advanceEntry(ENTRY, series({ [D22]: 110 }), D22);

test('a filled close raises the high and remembers the one before it', () => {
  assert.deepEqual(filled, { ...ENTRY, ath: 110, athDate: D22, lastClose: 110, lastDate: D22, beforeFilled: { day: D22, ath: 105, athDate: '2026-03-02' } });
  assert.deepEqual(upd.displayFor(filled), { distancePct: 0, athDate: D22, monthsAgo: 0, lastDate: D22 }); // the field is not exported
});

test('a lower own close takes the filled high back', () => {
  const e = upd.advanceEntry(filled, series({ [D22]: 108 }));
  assert.deepEqual(e, { ...ENTRY, ath: 108, athDate: D22, lastClose: 108, lastDate: D22 });
  assert.equal(upd.displayFor(e).distancePct, 0);
  // Below the old high: the old high is back, with its own day.
  assert.deepEqual(high(upd.advanceEntry(filled, series({ [D22]: 104 }))), [105, '2026-03-02', undefined]);
  // The old high never rested on the filled day, so a later day of the window can be the new one.
  assert.deepEqual(high(upd.advanceEntry(filled, series({ [D22]: 108, [D23]: 109 }))), [109, D23, undefined]);
});

test('a higher own close replaces the filled high', () => {
  assert.deepEqual(high(upd.advanceEntry(filled, series({ [D22]: 111 }))), [111, D22, undefined]);
});

test('the same close changes nothing: a failed fetch leaves the fill in the store, the correction may still come', () => {
  const again = upd.advanceEntry(filled, series({ [D22]: 110 }));
  assert.deepEqual(again, filled);
  assert.deepEqual(high(upd.advanceEntry(again, series({ [D22]: 108 }))), [108, D22, undefined]);
});

test('while the day is missing the high stays, and the correction still works afterwards', () => {
  const gone = upd.advanceEntry(filled, series({ [D23]: 107 }));
  assert.deepEqual(high(gone), high(filled));
  assert.deepEqual([gone.lastClose, gone.lastDate], [107, D23]);
  assert.deepEqual(high(upd.advanceEntry(gone, series({ [D22]: 108, [D23]: 107 }))), [108, D22, undefined]);
});

test('the same day filled again remembers the high before the first fill', () => {
  const e = upd.advanceEntry(filled, series({ [D22]: 109 }), D22);
  assert.deepEqual(high(e), [109, D22, { day: D22, ath: 105, athDate: '2026-03-02' }]);
  assert.deepEqual(high(upd.advanceEntry(e, series({ [D22]: 108 }))), [108, D22, undefined]);
});

test('two filled highs on two days are taken back one by one', () => {
  const two = upd.advanceEntry(filled, series({ [D23]: 115 }), D23); // Yahoo has emptied 22.12.
  assert.deepEqual(high(two), [115, D23, { day: D23, ath: 110, athDate: D22, beforeFilled: { day: D22, ath: 105, athDate: '2026-03-02' } }]);
  assert.deepEqual(high(upd.advanceEntry(two, series({ [D23]: 101 }))), [110, D22, { day: D22, ath: 105, athDate: '2026-03-02' }]);
  assert.deepEqual(high(upd.advanceEntry(two, series({ [D22]: 108, [D23]: 101 }))), [108, D22, undefined]);
});

test('an own close above the filled high drops the memory', () => {
  assert.deepEqual(high(upd.advanceEntry(filled, series({ [D23]: 120 }))), [120, D23, undefined]);
  assert.deepEqual(high(upd.advanceEntry(filled, series({ [D22]: 108, [D23]: 120 }))), [120, D23, undefined]);
});

test('a split in between freezes the entry as before', () => {
  const e = upd.advanceEntry(filled, series({ [D22]: 10.8 }, 9));
  assert.deepEqual([e.needsReseed, ...high(e)], [true, ...high(filled)]);
  assert.equal(upd.displayFor(e), null);
});

test('without a fill, or with one below the high, the entry is byte for byte the one without the feature', () => {
  const plain = upd.advanceEntry(ENTRY, series({ [D22]: 110 }));
  assert.equal(JSON.stringify(plain), JSON.stringify({ ...ENTRY, ath: 110, athDate: D22, lastClose: 110, lastDate: D22 }));
  const below = upd.advanceEntry(ENTRY, series({ [D22]: 104 }), D22);
  assert.equal(JSON.stringify(below), JSON.stringify({ ...ENTRY, lastClose: 104, lastDate: D22 }));
});

test('the run takes the fills from the daily file of the run day; without that file it warns and goes on', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ath-filled-')), prices = path.join(dir, 'prices'), stateFile = path.join(dir, 'ath-state.json');
  const log = console.log, runDate = process.env.RUN_DATE_UTC;
  let printed = [];
  const run = (runDay, closes, daily) => {
    store.saveAll(prices, { FILL: series(closes), OWN: series(closes) });
    if (daily) fs.writeFileSync(path.join(prices, runDay + '.json'), JSON.stringify(daily));
    printed = [];
    process.env.RUN_DATE_UTC = runDay;
    // The clock is already past midnight UTC: the daily file still carries the frozen day of the run.
    try { console.log = line => printed.push(String(line)); upd.runUpdateAthState(stateFile, prices, { today: () => '2027-01-01' }); }
    finally { console.log = log; }
    return JSON.parse(fs.readFileSync(stateFile, 'utf8')).entries;
  };
  try {
    fs.writeFileSync(stateFile, JSON.stringify({ entries: { FILL: ENTRY, OWN: ENTRY } }));
    const row = { close: 110, asOf: D22, pulledOn: D23, currency: 'USD' };
    let e = run(D23, { [D22]: 110 }, { FILL: { ...row, filledFrom: 'regularMarketPrice' }, OWN: row });
    assert.deepEqual(high(e.FILL), [110, D22, { day: D22, ath: 105, athDate: '2026-03-02' }]);
    assert.deepEqual(high(e.OWN), [110, D22, undefined]);
    assert.ok(!printed.some(l => l.includes('::')), printed.join('\n'));
    e = run(D24, { [D22]: 108 }, { FILL: { ...row, close: 108, pulledOn: D24 }, OWN: { ...row, close: 108, pulledOn: D24 } });
    assert.deepEqual(high(e.FILL), [108, D22, undefined]);
    assert.deepEqual(high(e.OWN), [110, D22, undefined]); // an own close that raised the high keeps it, as before
    e = run('2026-12-28', { [D24]: 112 }, null);
    assert.deepEqual(high(e.FILL), [112, D24, undefined]);
    assert.ok(printed.some(l => l.startsWith('::warning::[ath] Tagesdatei ')), printed.join('\n'));
    for (const text of ['{', '[]']) {
      fs.writeFileSync(path.join(prices, '2026-12-29.json'), text);
      run('2026-12-29', { [D24]: 112 }, null);
      assert.ok(printed.some(l => l.startsWith('::warning::[ath] Tagesdatei ')), text);
    }
  } finally {
    if (runDate === undefined) delete process.env.RUN_DATE_UTC; else process.env.RUN_DATE_UTC = runDate;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
