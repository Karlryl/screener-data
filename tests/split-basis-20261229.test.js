'use strict';
// 29.12.2026: six Japanese firms split their shares on one day. Yahoo sent the new price with the old share count (HORIBA 5.2 bn USD shown as
// 1.0 bn; Sinfonia and PILLAR fell below the size floor and left the boards) and kept the 52-week high and the earnings per old share.
// Every state of the vendor is checked on the real table: price new / count old, both new (the vendor has corrected itself), both old, mixed.
// The run day, set before the first require: lib/market-cap-guard.js reads it once.
process.env.RUN_DATE_UTC = '2026-12-30';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const guard = require('../lib/market-cap-guard.js');
const { splitRow, splitBasisGaps } = require('../lib/split-basis.js');
const { buildUniverse, validateUniverse, main } = require('../scripts/write-filter-universe.js');
const { buildFeed } = require('../scripts/write-bewertung-export.js');
const { explained } = require('../scripts/feed-fill-guard.js');
const store = require('../lib/price-history-store.js');

const FLOOR = 8e8, JPY = 0.006144507, VND = 0.00003850597, AT = '2026-12-30T10:07:00.000Z';
// new = price per new share, old = price per old share, high = the vendor's 52-week high per old share; all in the listing currency.
const CASES = {
  '6856.T': { ccy: 'JPY', fx: JPY, factor: 5, new: 4038, old: 17225, high: 30100 },
  '9104.T': { ccy: 'JPY', fx: JPY, factor: 3, new: 2467, old: 7130, high: 7704 },
  '6305.T': { ccy: 'JPY', fx: JPY, factor: 3, new: 1773.5, old: 5260, high: 7225 },
  '6465.T': { ccy: 'JPY', fx: JPY, factor: 2, new: 2678, old: 5445, high: 5904 },
  '6507.T': { ccy: 'JPY', fx: JPY, factor: 3, new: 3695, old: 10540, high: 16900 },
  '6490.T': { ccy: 'JPY', fx: JPY, factor: 3, new: 3325, old: 9500, high: 13050 },
  HRIBF: { ccy: 'USD', fx: 1, factor: 5, new: 26, old: 131.57, high: 166.67 },
  MSLOF: { ccy: 'USD', fx: 1, factor: 3, new: 15, old: 42.1, high: 46.27 },
  HTCMF: { ccy: 'USD', fx: 1, factor: 3, new: 11.4, old: 35.5, high: 37 },
  'BCM.VN': { ccy: 'VND', fx: VND, factor: 1.14, new: 23250, old: 26500, high: 83700 },
};
const EX = t => guard.table[t].quoteFrom, BEFORE = '2026-12-28T06:30:00.000Z';
const snap = (t, { quote, count, time = EX(t) + 'T06:30:00.000Z', pulled = '2026-12-22', high = CASES[t]?.high, fx = CASES[t].fx, ccy = CASES[t].ccy }) => {
  const m = value => ({ value, asOf: pulled + 'T12:00:00.000Z' });
  return { meta: { ticker: t, name: t, sector: 'Industrials', industry: 'Machinery', tradingCurrency: ccy, tradingCurrencyOriginal: ccy,
    reportingCurrency: 'USD', reportingCurrencyOriginal: ccy, fxConverted: true, tradingFxRateApplied: fx, fxRateApplied: fx, asOf: AT },
  price: { regularMarketPrice: quote * fx, currencyUnit: 'USD' },
  marketCap: { value: quote * fx * count, source: 'yahoo_quote', asOf: AT, regularMarketTime: time },
  metrics: { fiftyTwoWeekHigh: m(high * fx), pe: m(17.7), forwardPE: m(21.4), dividendYield: m(1.7), dividendStatus: { value: 'zahlt' }, priceSales: m(2.2) },
  external: { earningsHistory: [{ quarter: '2026-09-30', epsActual: 250 }] }, annual: {}, timeseries: {} };
};
const applied = s => { const status = guard.applyMarketCapGuard(s).status; return [status, s.marketCap.value]; };
const near = (a, b, text) => assert.ok(Math.abs(a / b - 1) < 1e-9, `${text}: ${a} instead of ${b}`);

test('market cap in every state of the vendor', () => {
  for (const [t, c] of Object.entries(CASES)) {
    const { shares, wrongShares: [oldCount] } = guard.table[t];
    assert.ok(Math.abs(shares / oldCount / c.factor - 1) < 0.005, t + ': the row keeps the count definition of the vendor');
    let [status, value] = applied(snap(t, { quote: c.new, count: oldCount }));
    assert.equal(status, 'corrected', t); near(value, c.new * c.fx * shares, t + ' new price, old count');
    [status, value] = applied(snap(t, { quote: c.new, count: oldCount * c.factor }));
    assert.equal(status, 'confirmed', t); near(value, c.new * c.fx * oldCount * c.factor, t + ' the vendor has corrected itself');
    for (const total of guard.table[t].alsoRightShares || []) assert.equal(applied(snap(t, { quote: c.new, count: total }))[0], 'confirmed', t + ': issued shares with treasury shares');
    [status, value] = applied(snap(t, { quote: c.old, count: oldCount, time: BEFORE }));
    assert.equal(status, 'confirmed', t); near(value, c.old * c.fx * oldCount, t + ' old price with old count is right, never multiplied');
    // A price above maxQuote after the ex-date: old, or a new one that has risen (BCM.VN by 10 %) beside the old count. Never shown.
    for (const state of [{ quote: c.old, count: oldCount }, { quote: c.old, count: oldCount, time: null }, { quote: c.old, count: shares }, { quote: c.new, count: oldCount * 1.5 }, { quote: c.new, count: oldCount, time: BEFORE }]) {
      const s = snap(t, state);
      assert.deepEqual(applied(s), ['withheld', null], t + ' ' + JSON.stringify(state));
      assert.match(s.meta.marketCapReason, /^Börsenwert nicht verlässlich: .* noch nicht belegt\.$/, t);
    }
  }
});

test('Sinfonia and PILLAR stand above the size floor again, on the path of the full pull (price handed over)', () => {
  for (const t of ['6507.T', '6490.T']) {
    const c = CASES[t], s = snap(t, { quote: c.new, count: guard.table[t].wrongShares[0], pulled: '2026-12-30' }), price = s.price.regularMarketPrice;
    assert.ok(s.marketCap.value < FLOOR, t + ' was removed for this value');
    delete s.price;
    assert.equal(guard.applyMarketCapGuard(s, price).status, 'corrected');
    assert.ok(s.marketCap.value > 1.3e9, t + ' ' + s.marketCap.value);
    assert.equal(guard.correctedBelowFloor(s, FLOOR), false, t);
  }
});

test('counts that flip without a split today: VHM and LIC', () => {
  for (const [t, ccy, fx, quote] of [['VHM.VN', 'VND', VND, 48000], ['LICI.NS', 'INR', 0.01068633, 403.6], ['LICI.BO', 'INR', 0.01068633, 402.5]]) {
    const { shares, wrongShares: [half] } = guard.table[t], state = count => snap(t, { quote, count, fx, ccy, high: 1 });
    assert.equal(shares, 2 * half, t);
    for (const [count, expected] of [[half, 'corrected'], [shares, 'confirmed']]) {
      const [status, value] = applied(state(count));
      assert.equal(status, expected, t); near(value, quote * fx * shares, t);
    }
    assert.deepEqual(splitBasisGaps(state(half)), {}, t + ': no split row');
  }
});

test('MSLOY has no market cap while the ratio of receipt to share is open, only from 30.12.2026 on', () => {
  const s = at => ({ meta: { ticker: 'MSLOY', tradingCurrency: 'USD' }, price: { regularMarketPrice: 22.48, currencyUnit: 'USD' }, marketCap: { value: 1.5e10, asOf: at }, metrics: {} });
  assert.equal(guard.applyMarketCapGuard(s('2026-12-29T10:00:00Z')).status, 'no-row');
  assert.equal(guard.applyMarketCapGuard(s('2026-12-30T10:00:00Z')).status, 'withheld');
});

test('figures per old share: withheld exactly while they are on the old basis', () => {
  for (const [t, c] of Object.entries(CASES)) {
    const count = guard.table[t].wrongShares[0], gaps = o => Object.keys(splitBasisGaps(snap(t, { quote: c.new, count, ...o }))).sort().join();
    assert.equal(gaps({}), 'd52', t + ': ratios of the pull before the split divide old by old and stay');
    assert.equal(gaps({ pulled: '2026-12-31' }), 'd52,dy,fpe,pe', t + ': a later pull still brings the old high');
    assert.equal(gaps({ pulled: '2026-12-31', high: c.high / c.factor }), 'dy,fpe,pe', t + ': the distance returns with the new high');
    assert.equal(gaps({ pulled: '2026-12-31', high: c.high / c.factor * 1.03 }), 'dy,fpe,pe', t + ': also with a rate some days off');
    assert.equal(gaps({ quote: c.old, time: BEFORE }), '', t + ': price and high both per old share');
    assert.ok(splitRow(snap(t, { quote: c.new, count })), t);
  }
  assert.deepEqual(splitBasisGaps({ meta: { ticker: 'AAPL' } }), {});
});

test('the filter shows the reasons and no value beside them; the valuation export drops the quarters per old share', () => {
  const t = '6856.T', c = CASES[t], count = guard.table[t].wrongShares[0];
  const feed = o => { const s = snap(t, { quote: c.new, count, ...o }); guard.applyMarketCapGuard(s); return [s, buildUniverse({ snapshots: [s], generatedAt: AT })]; };
  const [first, today] = feed({}), row = today.rows[0];
  assert.deepEqual(validateUniverse(today, 1000), []);
  assert.deepEqual([row.d52, row.pe, row.fpe, row.dy, row.dySt], [undefined, 17.7, 21.4, 1.7, 'zahlt']);
  assert.ok(row.aus.includes('Abstand zum 52-Wochen-Hoch wird nicht gezeigt, weil das Hoch von Yahoo noch für die Aktie vor der Änderung der Aktienzahl vom 29.12.2026 gilt.'));
  assert.equal(row.ps, undefined); assert.ok(row.aus.includes('P/S und EV/Sales werden nicht gezeigt, weil noch nicht geprüft ist, ob sie zur neuen Aktienzahl vom 29.12.2026 passen.'));
  assert.equal(explained(row, 'd52'), true); assert.ok(!row.aus.includes('d52-implausible'));
  const right = feed({ count: count * c.factor })[1].rows[0];
  assert.equal(right.ps, 2.2); assert.ok(!right.aus.some(a => a.startsWith('P/S')), 'the vendor count is right: the multiple returns');
  const [, later] = feed({ pulled: '2026-12-31' }), full = later.rows[0];
  assert.deepEqual(validateUniverse(later, 1000), []);
  assert.deepEqual([full.d52, full.pe, full.peSt, full.fpe, full.dy, full.dySt], [undefined, undefined, 'unbekannt', undefined, undefined, 'unbekannt']);
  for (const key of ['pe', 'fpe', 'dy', 'd52']) {
    const both = structuredClone(later); both.rows[0][key] = key === 'd52' ? -5 : 5;
    assert.ok(validateUniverse(both, 1000).some(e => e.includes('figure per old share beside its split reason')), key);
  }
  assert.equal(full.aus.filter(a => a.includes('Änderung der Aktienzahl') || a.includes('neue Aktienzahl')).length, 4);
  assert.ok(!buildFeed({ snapshots: [first], generatedAt: AT }).rows.some(r => r.q4), 'q4 per old share beside the new price');
  const [old] = feed({ quote: c.old, time: BEFORE });
  assert.equal(buildFeed({ snapshots: [old], generatedAt: AT }).rows[0].q4.length, 1);
});

test('every split row carries what the mechanism needs, no other row has an old-basis high', () => {
  for (const t of Object.keys(CASES)) {
    const r = guard.table[t];
    assert.ok(r.maxQuote > CASES[t].new && r.maxQuote < CASES[t].old && r.oldBasisHigh === CASES[t].high, t);
    assert.ok(r.reviewBy > r.validFrom && r.reviewByReason && r.source.crossCheck, t);
  }
  assert.deepEqual(Object.keys(guard.table).filter(t => guard.table[t].oldBasisHigh !== undefined).sort(), Object.keys(CASES).sort());
});

test('part B: the writer reads the closes of the current run (FINDASH_PRICES_DIR), not the store of the checkout', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'split-prices-')), v1 = path.join(dir, 'v1'), snapshots = path.join(dir, 'snapshots');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.mock.method(console, 'log', () => {});
  fs.mkdirSync(snapshots); fs.mkdirSync(path.join(v1, 'full'), { recursive: true });
  const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
  // FEIM on 29.12.2026: high of the pull of 11.12. 89.76, closes above it since, quote 93.31; the store before the run ended at 96.79.
  write(path.join(snapshots, 'FEIM.json'), { meta: { ticker: 'FEIM', name: 'Frequency Electronics, Inc.', tradingCurrency: 'USD', reportingCurrency: 'USD', fxConverted: true, tradingFxRateApplied: 1, fxRateApplied: 1, asOf: '2026-12-29T10:00:00.000Z' },
    price: { regularMarketPrice: 93.31, currencyUnit: 'USD' }, marketCap: { value: 1.05e9, asOf: '2026-12-29T10:00:00.000Z', regularMarketTime: '2026-12-28T21:00:00.000Z' },
    metrics: { fiftyTwoWeekHigh: { value: 89.76, asOf: '2026-12-11T18:46:00.891Z' } }, annual: {}, timeseries: {} });
  const header = { schema: 'findash-export/v1', generated_at: '2026-12-29T11:08:30.235Z', generatedFromSnapshots: 1 };
  write(path.join(v1, 'index.json'), { ...header, branches: ['energy'] });
  write(path.join(v1, 'full', 'energy.json'), { ...header, profitable: [], unprofitable: [] });
  write(path.join(v1, 'excluded.json'), { ...header, rows: [{ beine: [{ ticker: 'FEIM', reason: 'non-us' }] }] });
  const closes = [['2026-12-11', 80.32], ['2026-12-14', 83.77], ['2026-12-15', 85.61], ['2026-12-16', 88.4], ['2026-12-17', 95.67], ['2026-12-18', 102.79], ['2026-12-21', 104.42],
    ['2026-12-22', 99.88], ['2026-12-23', 100.14], ['2026-12-24', 96.79], ['2026-12-28', 93.31]].map(([date, close]) => ({ date, close }));
  store.saveAll(path.join(dir, 'before'), { FEIM: closes.slice(0, -1) }); store.saveAll(path.join(dir, 'today'), { FEIM: closes });
  const saved = process.env.FINDASH_PRICES_DIR;
  t.after(() => { if (saved === undefined) delete process.env.FINDASH_PRICES_DIR; else process.env.FINDASH_PRICES_DIR = saved; });
  const d52 = name => {
    process.env.FINDASH_PRICES_DIR = path.join(dir, name);
    assert.equal(main(['--snapshots', snapshots, '--v1-dir', v1, '--ath-file', path.join(dir, 'none.json')]), 0);
    return JSON.parse(fs.readFileSync(path.join(v1, 'filter', 'universum.json'), 'utf8')).rows[0].d52;
  };
  assert.equal(d52('today'), undefined);
  assert.equal(d52('before'), 0, 'the store of the run before leaves the rule silent');
});
