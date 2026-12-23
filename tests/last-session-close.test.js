'use strict';
/**
 * The close Yahoo leaves out of the newest daily bar comes from the quote of the same answer, but only when the answer
 * proves it (23.12.2026: 4,352 US and Canadian listings without the close of 22.12.). Hermetic, synthetic answers.
 * Run: node tests/last-session-close.test.js
 * Break-once: --prove-red=<reason> removes that one refusal from the source under test (reasons: see REFUSALS),
 *   --prove-red=fill removes the fill, --prove-red=warning lifts the warning threshold. Each must turn the file red.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { spawnSync } = require('node:child_process');
const store = require('../lib/price-history-store.js');

const PULL = path.join(__dirname, '..', 'pull-historical-prices.js'), MERGE = path.join(__dirname, '..', 'scripts', 'merge-price-shards.js');
const BROKEN = (process.argv.find(a => a.startsWith('--prove-red=')) || '').slice('--prove-red='.length);
const swap = (from, to) => source => {
  assert.equal(source.split(from).length, 2, `break anchor not unique: ${from}`);
  return source.replace(from, to);
};
const withoutRefusal = reason => swap(`return refuse('${reason}')`, 'void 0');
function load(file, change = s => s) {
  const m = new Module(file, module);
  Object.assign(m, { filename: file, paths: Module._nodeModulePaths(path.dirname(file)) });
  m._compile(change(fs.readFileSync(file, 'utf8').replace(/^#!/, '//')), file);
  return m.exports;
}
const pull = load(PULL, !BROKEN || BROKEN === 'warning' ? undefined
  : BROKEN === 'fill' ? swap('if (session.price != null) quotes.push(', 'if (false) quotes.push(') : withoutRefusal(BROKEN));
const { closeGapLines } = load(MERGE, BROKEN === 'warning' ? swap('CLOSE_GAP_WARN_SHARE = 0.2', 'CLOSE_GAP_WARN_SHARE = 2') : undefined);

const EST = -5 * 3600;
const at = (iso, offset = EST) => new Date(Date.parse(iso + 'Z') - offset * 1000); // exchange-local wall time
const bar = (day, close, rest = {}) => ({ date: at(day + 'T09:30:00'), low: 276.8450012207031, high: 315, volume: 3906002, close, adjclose: close, ...rest });
// CDNS as Yahoo sent it on 23.12.2026 at 12:08 UTC, shortened to three bars.
const NOON = at('2026-12-23T07:08:00').getTime();
const answer = (meta = {}, last = {}, more = {}) => ({
  meta: { currency: 'USD', gmtoffset: EST, regularMarketTime: at('2026-12-22T16:00:01'), regularMarketPrice: 277.71, fulldayPrice: 278.1,
    currentTradingPeriod: { regular: { start: at('2026-12-23T09:30:00'), end: at('2026-12-23T16:00:00') } }, ...meta },
  quotes: [bar('2026-12-18', 324.3299865722656), bar('2026-12-21', 322.4100036621094), bar('2026-12-22', null, last)], ...more,
});
const period = (day, end = '16:00:00', offset = EST) => ({ currentTradingPeriod: { regular: { start: at(day + 'T09:30:00', offset), end: at(day + 'T' + end, offset) } } });
const usable = a => a.quotes.filter(q => q.adjclose > 0).map(q => ({ date: pull.exchangeLocalDate(q.date, a.meta.gmtoffset), close: q.adjclose }));
const look = (a, now = NOON, lib = pull) => lib.lastSessionClose(a, usable(a), now);
const pullSeries = (a, existing = [], lib = pull) => lib.fetchAndMergeSeries('CDNS', existing, async () => a);

test('the missing close of the finished session comes from the quote, in the form of a bar', async () => {
  const r = await pullSeries(answer(), [{ date: '2026-12-22', close: 300 }]);
  assert.deepEqual(r.arr, [{ date: '2026-12-18', close: 324.3299865722656 }, { date: '2026-12-21', close: 322.4100036621094 },
    { date: '2026-12-22', close: 277.7099914550781 }]); // the value Yahoo's own bars carry for 277.71; not the stored intraday 300, not fulldayPrice
  assert.deepEqual([r.latestDate, r.latestClose], ['2026-12-22', 277.7099914550781]);
  assert.deepEqual(pull.dailyRow(r, '2026-12-23'), { close: 277.7099914550781, asOf: '2026-12-22', pulledOn: '2026-12-23', currency: 'USD', filledFrom: 'regularMarketPrice' });
});

test('an answer with its close is untouched and unmarked', async () => {
  const a = answer({}, { close: 277.5, adjclose: 277.5 }), r = await pullSeries(a);
  assert.equal(r.latestClose, 277.5);
  assert.deepEqual(r.session, { day: '2026-12-22', missing: false, price: null, refused: null });
  assert.ok(!('filledFrom' in pull.dailyRow(r, '2026-12-23')));
});

test('a series without any adjclose is filled on its raw basis', () => {
  const a = answer();
  for (const q of a.quotes) delete q.adjclose;
  assert.equal(pull.lastSessionClose(a, [{ date: '2026-12-21', close: 322.41 }], NOON).price, 277.7099914550781);
});

// reason -> answers that must stay empty for exactly that reason. Everything else in the answer is in order.
const REFUSALS = {
  'no-empty-newest-bar': [['a close without adjclose', answer({}, { close: 2777.1 })]],
  'quote-of-another-day': [['the quote stopped the day before', answer({ regularMarketTime: at('2026-12-21T16:00:01') })],
    ['no quote time', answer({ regularMarketTime: undefined })]],
  'session-end-not-proven': [
    ['Yahoo still reports the session as current, last trade before its end', answer({ ...period('2026-12-22'), regularMarketTime: at('2026-12-22T13:00:01') })],
    ['no trading period in the answer', answer({ currentTradingPeriod: undefined })]],
  'no-valid-price': [['a text', answer({ regularMarketPrice: '277.71' })], ['not a number', answer({ regularMarketPrice: NaN })],
    ['zero', answer({ regularMarketPrice: 0 })], ['missing', answer({ regularMarketPrice: null })]],
  'outside-low-high': [['above the high', answer({ regularMarketPrice: 315.01 })], ['below the low', answer({ regularMarketPrice: 276.84 })],
    ['main unit against a bar in pence', answer({ currency: 'GBp', regularMarketPrice: 2.7771 })]],
  'dividend-or-split': [['dividend on the day', answer({}, {}, { events: { dividends: [{ date: at('2026-12-22T09:30:00'), amount: 0.5 }] } })],
    ['split on the next day', answer({}, {}, { events: { splits: [{ date: at('2026-12-23T09:30:00'), numerator: 21, denominator: 20 }] } })],
    ['undated event', answer({}, {}, { events: { splits: [{ numerator: 2, denominator: 1 }] } })]],
  'adjustment-not-proven': [['the bar before is already adjusted for something later', (() => { const a = answer(); a.quotes[1].adjclose *= 0.98; return a; })()]],
};
for (const [reason, cases] of Object.entries(REFUSALS)) {
  test(`refused: ${reason}`, async () => {
    for (const [name, a] of cases) {
      const now = NOON, s = look(a, now);
      assert.deepEqual([s.day, s.missing, s.price, s.refused], ['2026-12-22', true, null, reason], name);
      assert.equal((await pullSeries(a)).latestDate, '2026-12-21', name);
    }
    // The refusal does the work alone: without it the first answer would be filled.
    assert.notEqual(look(cases[0][1], NOON, load(PULL, withoutRefusal(reason))).price, null, 'another check already refuses this answer');
  });
}

test('no low or high, no exchange offset, and an older day behind an empty bar are never filled', () => {
  assert.equal(look(answer({}, { low: null })).refused, 'outside-low-high');
  assert.equal(look(answer({}, { high: 0 })).refused, 'outside-low-high');
  assert.equal(look(answer({ gmtoffset: undefined })).refused, 'no-exchange-offset');
  const a = answer();
  a.quotes.push(bar('2026-12-23', null, { low: null, high: null, volume: null }));
  assert.equal(look(a).refused, 'no-empty-newest-bar');
});

test('an emptied bar is counted once the next session trades, and is no gap when nothing traded', () => {
  const empty = { low: null, high: null, volume: null }, during = at('2026-12-23T09:33:00').getTime();
  const a = answer({ regularMarketTime: at('2026-12-23T09:32:04') }, empty); // AAPL on 23.12.2026 at 14:33 UTC
  a.quotes.push(bar('2026-12-23', 341.6));
  assert.deepEqual(look(a, during), { day: '2026-12-22', missing: true, price: null, refused: 'no-empty-newest-bar' });
  const b = answer({ regularMarketTime: at('2026-12-21T16:00:00') }, empty); // AKRTF: last trade on 21.12.
  b.quotes.push(bar('2026-12-23', null, empty));
  assert.deepEqual(look(b, during), { day: '2026-12-21', missing: false, price: null, refused: null });
});

test('low and high tolerate only the rounding of a 32-bit bar', () => {
  assert.equal(look(answer({ regularMarketPrice: 276.845 })).refused, null); // bar low 276.8450012
  assert.equal(look(answer({ regularMarketPrice: 276.843 })).refused, 'outside-low-high');
});

test('half trading day: the shorter session counts once the answer or its own end proves it', () => {
  const half = p => { const a = answer({ ...p, regularMarketTime: at('2026-12-24T13:00:01') }); a.quotes.push({ ...a.quotes.pop(), date: at('2026-12-24T09:30:00') }); return a; };
  const nextMorning = at('2026-12-25T04:00:00').getTime();
  assert.equal(look(half(period('2026-12-28')), nextMorning).price, 277.7099914550781);
  assert.equal(look(half(period('2026-12-24', '13:00:00')), nextMorning).price, 277.7099914550781);
  assert.equal(look(half(period('2026-12-24')), nextMorning).refused, 'session-end-not-proven'); // Yahoo without the early end
});

test('Seoul: Yahoo ends the period at 15:00, trading goes on to 15:30', () => {
  const KST = 9 * 3600, day = d => at(d + 'T09:00:00', KST);
  const a = answer({ gmtoffset: KST, regularMarketTime: at('2026-12-23T15:10:00', KST), ...period('2026-12-23', '15:00:00', KST) });
  a.quotes.forEach((q, i) => { q.date = day(['2026-12-21', '2026-12-22', '2026-12-23'][i]); });
  assert.deepEqual(look(a, at('2026-12-23T15:10:05', KST).getTime()), { day: '2026-12-22', missing: false, price: null, refused: null });
  a.meta.regularMarketTime = at('2026-12-23T15:30:04', KST);
  assert.equal(look(a, at('2026-12-24T00:10:00', KST).getTime()).price, 277.7099914550781);
});

test('Australia and New Zealand: the day comes twice, its close is taken from the second bar', async () => {
  const NZDT = 13 * 3600, a = answer({ gmtoffset: NZDT, regularMarketTime: at('2026-12-23T16:59:58', NZDT), regularMarketPrice: 300, ...period('2026-12-24', '13:00:00', NZDT) });
  a.quotes = [bar('2026-12-22', 299), bar('2026-12-23', null), bar('2026-12-23', 301)];
  a.quotes.forEach((q, i) => { q.date = at(['2026-12-22T10:00:00', '2026-12-23T10:00:00', '2026-12-23T16:59:58'][i], NZDT); });
  const r = await pullSeries(a);
  assert.deepEqual([r.arr, r.session.missing], [[{ date: '2026-12-22', close: 299 }, { date: '2026-12-23', close: 301 }], false]);
});

test('counts per market, over all runners, with a warning above 20 %', () => {
  const [filled, missing, fine] = [look(answer()), look(answer({ regularMarketPrice: 1 })), look(answer({}, { close: 280, adjclose: 280 }))];
  const runner = list => { const gaps = {}; for (const [symbol, s] of list) pull.countSession(gaps, symbol, s); return { closeGaps: gaps }; };
  const a = runner([['CDNS', filled], ['BRK-B', missing], ['HUBB', fine], ['KXS.TO', missing]]);
  assert.deepEqual(a.closeGaps, { US: { fetched: 3, before: 2, after: 1, refused: { 'outside-low-high': 1 } }, TO: { fetched: 1, before: 1, after: 1, refused: { 'outside-low-high': 1 } } });
  // One of five is 20 %: no warning, although the runner alone saw 1 of 1 in Toronto and 1 of 3 in the US.
  const b = runner([['AAPL', fine], ['MSFT', fine], ['A.TO', fine], ['B.TO', fine], ['C.TO', fine], ['D.TO', fine]]);
  const quiet = closeGapLines([a, b, {}]);
  assert.equal(quiet.length, 2);
  assert.ok(quiet.every(l => !l.includes('::')), quiet.join('\n'));
  const loud = closeGapLines([a, b, runner([['EE', missing]])]).filter(l => l.startsWith('::warning::'));
  assert.equal(loud.length, 1);
  assert.match(loud[0], /Markt US: fehlte bei 3 von 6 abgerufenen Notierungen, .* bei 2 \{"outside-low-high":2\}/);
  assert.deepEqual(closeGapLines([runner([['AAPL', fine]])]), []);
});

test('the merge step prints the warning and stays green, also without a readable report', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'last-close-'));
  try {
    const prices = path.join(dir, 'prices'), reports = path.join(dir, 'in');
    fs.mkdirSync(reports);
    store.saveAll(prices, { CDNS: [{ date: '2026-12-22', close: 277.7099914550781 }] });
    const merge = () => {
      fs.writeFileSync(path.join(prices, '2026-12-23.shard-0.json'), '{"CDNS":{"close":277.7099914550781,"asOf":"2026-12-22","filledFrom":"regularMarketPrice"}}');
      fs.writeFileSync(path.join(prices, '2026-12-23.shard-1.json'), '{}');
      return spawnSync(process.execPath, [MERGE, '--prices', prices, '--date', '2026-12-23', '--expected-shards', '2', '--reports', reports], { encoding: 'utf8' });
    };
    const report = (i, gaps) => fs.writeFileSync(path.join(reports, `prices-shard-report-${i}.json`), JSON.stringify({ shard: i, closeGaps: gaps }));
    report(0, { US: { fetched: 10, before: 9, after: 5, refused: { 'quote-of-another-day': 5 } } });
    report(1, { US: { fetched: 10, before: 9, after: 0, refused: {} } });
    let r = merge();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^::warning::Schlusskurs .*Markt US: fehlte bei 18 von 20 .* bei 5 /m);
    assert.equal(JSON.parse(fs.readFileSync(path.join(prices, '2026-12-23.json'), 'utf8')).CDNS.filledFrom, 'regularMarketPrice');
    fs.writeFileSync(path.join(reports, 'prices-shard-report-0.json'), '{');
    fs.writeFileSync(path.join(reports, 'prices-shard-report-1.json'), '{"closeGaps":{"US":null}}');
    r = merge();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /::warning::Schlusskurs-Luecken ohne Preis-Shard 0/);
    assert.match(r.stdout, /::warning::Schlusskurs-Luecken nicht zaehlbar/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the daily run hands the runner reports to the merge step', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'daily-pull.yml'), 'utf8');
  assert.match(yml, /merge-price-shards\.js --prices prices --date "\$RUN_DATE_UTC" --expected-shards 4 --reports price-shards-in\n/);
});
