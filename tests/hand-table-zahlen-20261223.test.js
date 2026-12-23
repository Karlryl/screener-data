'use strict';
// Guard for the wrong numbers of the daily run of 23.12.2026, on its real snapshots (tests/fixtures/hand-table-zahlen-20261223.json).
// - Bosch Limited (BOSCHLTD.NS, .BO): 1:5 split and 3:1 bonus, ex 23.12.2026, one share becomes 20. Yahoo had the new price and the
//   old count (0.98 instead of 19.6 bn USD), the old 52-week high (d52 -94.8 %) and, in its live summary, old earnings per share
//   (P/E 3.5, forward P/E 2.9). A quote from before the ex-date must never be multiplied by 20: quoteFrom checks Yahoo's quote time.
// - Four China A-shares (301263, 301086, 300863, 000990): Yahoo fell back to the share count from before the bonus issue of 2026.
// - KB Home: vendor gross margin equal to the operating margin; the filed housing gross margin of the year is 15.2 %.
// Break-once: --prove-red drops the new entries, --prove-red-quote only the ex-date check; both must exit 1.
process.env.RUN_DATE_UTC = '2026-12-23';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const LIVE = ['configs/share-count-hand-table.json', 'configs/financial-known-cases.json', 'lib/market-cap-guard.js'];
const sha = () => LIVE.map(f => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex')).join();
const before = sha();
const guard = require('../lib/market-cap-guard.js');
const F = require('../lib/financial-known-cases.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { buildUniverse, validateUniverse } = require('../scripts/write-filter-universe.js');
const fx = require('./fixtures/hand-table-zahlen-20261223.json');
const live = JSON.parse(fs.readFileSync(path.join(ROOT, LIVE[0]), 'utf8'));
const cases = JSON.parse(fs.readFileSync(path.join(ROOT, LIVE[1]), 'utf8'));

const BOSCH = ['BOSCHLTD.NS', 'BOSCHLTD.BO'];
const CHINA = { '301263.SZ': [510597000, 425497500], '301086.SZ': [125864200, 90000000], '300863.SZ': [261406192, 188175836], '000990.SZ': [1701332549, 1215237535] };
const HOLDS = cases.metricHolds.filter(h => h.revision === '2026-12-23-zahlen');
if (process.argv.includes('--prove-red')) {
  for (const t of [...BOSCH, ...Object.keys(CHINA)]) delete guard.table[t];
  F.table.metricHolds = F.table.metricHolds.filter(h => h.revision !== '2026-12-23-zahlen');
}
if (process.argv.includes('--prove-red-quote')) for (const t of BOSCH) delete guard.table[t].quoteFrom;

const snap = (t, change = () => {}) => { const s = structuredClone(fx.snapshots[t]); change(s); return s; };
const row = s => {
  const feed = buildUniverse({ snapshots: [prepareSnapshot(s)], excluded: new Map([[s.meta.ticker, ['dup-issuer']]]), generatedAt: '2026-12-23T10:13:59.813Z' });
  assert.deepEqual(validateUniverse(feed, 1000), []);
  return feed.rows[0];
};
const close = (a, b) => assert.ok(Math.abs(a / b - 1) < 1e-6, `${a} vs ${b}`);
let passed = 0, failed = 0;
const check = (name, fn) => {
  try { fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message.split('\n')[0]); }
};

check('Bosch: the new price is multiplied by the count after split and bonus issue, on both listings', () => {
  assert.equal(442441500 / 3 / 5, 29496100, 'the bonus issue proves the old count');
  assert.equal(442441500 / 3 * 4, 589922000, 'and the new one');
  for (const t of BOSCH) {
    const s = snap(t), out = prepareSnapshot(s);
    assert.equal(out.marketCap.source, 'hand-table:shares', t);
    close(out.marketCap.value, s.price.regularMarketPrice * 589922000);
    close(out.marketCap.value, s.marketCap.value * 20);
    assert.equal(prepareSnapshot(out).marketCap.value, out.marketCap.value, t + ': a second pass never multiplies again');
  }
});

check('Bosch: a quote from before the ex-date, or without a date, is never multiplied but withheld', () => {
  const old = fx.before['BOSCHLTD.BO'];
  for (const t of BOSCH) for (const time of ['2026-12-22T10:29:15.000Z', undefined, 'kaputt', '2026-13-40T00:00:00Z']) {
    // The danger: today's pull (asOf on or after validFrom) returns the old price with the old count.
    const out = prepareSnapshot(snap(t, s => {
      s.price.regularMarketPrice = old.price.regularMarketPrice; s.marketCap.value = old.marketCap.value;
      if (time === undefined) delete s.marketCap.regularMarketTime; else s.marketCap.regularMarketTime = time;
    }));
    assert.equal(out.marketCap.value, null, `${t} ${time}`);
    assert.equal(out.marketCap.source, 'hand-table:market-cap-hold');
    // The old price with the new count is just as wrong and must not pass as confirmed.
    const mixed = prepareSnapshot(snap(t, s => { s.price.regularMarketPrice = 590; s.marketCap.value = 590 * 589922000; s.marketCap.regularMarketTime = time; }));
    assert.equal(mixed.marketCap.value, null, `${t} mixed ${time}`);
  }
  // A snapshot pulled before the ex-date is right as it stands and stays untouched.
  const kept = prepareSnapshot(structuredClone(old));
  assert.equal(kept.marketCap.value, old.marketCap.value);
});

check('Bosch: once Yahoo carries the new count the value passes unchanged; a half-adjusted count is withheld', () => {
  for (const t of BOSCH) {
    const right = snap(t, s => { s.marketCap.value *= 20; }), out = prepareSnapshot(right);
    assert.equal(out.marketCap.value, right.marketCap.value, t); assert.equal(out.marketCap.source, 'yahoo_quote');
    assert.equal(out.meta.marketCapReason, undefined);
    assert.equal(prepareSnapshot(snap(t, s => { s.marketCap.value *= 5; })).marketCap.value, null, t + ': split without bonus shares');
  }
});

check('Bosch: the pull writes the corrected value and withholds an old quote (production helper, native price)', () => {
  const { _applyAdsHandTable } = require('../pull-yahoo.js');
  const s = snap('BOSCHLTD.NS'); delete s.meta.priceCurrency;
  assert.equal(_applyAdsHandTable(s, 'BOSCHLTD.NS', s.price.regularMarketPrice / s.meta.tradingFxRateApplied).status, 'corrected');
  close(s.marketCap.value, fx.snapshots['BOSCHLTD.NS'].marketCap.value * 20);
  const old = snap('BOSCHLTD.NS'); delete old.meta.priceCurrency; old.marketCap.regularMarketTime = '2026-12-22T10:00:00.000Z';
  assert.equal(_applyAdsHandTable(old, 'BOSCHLTD.NS', old.price.regularMarketPrice / old.meta.tradingFxRateApplied).status, 'withheld');
});

check('Bosch: the distance to the 52-week high is empty with one sentence; P/E of the stored packet stays', () => {
  for (const t of BOSCH) {
    const r = row(snap(t));
    assert.equal(r.d52, undefined, t); assert.ok(r.pe > 50 && r.fpe > 40, t);
    assert.equal(r.aus.filter(a => a.startsWith('Abstand zum 52-Wochen-Hoch wird nicht gezeigt, weil ')).length, 1, t);
    assert.ok(!r.aus.some(a => /^(Forward )?P\/E wird/.test(a)), t);
  }
});

check('Bosch: the figures Yahoo already serves live (P/E 3.5, forward P/E 2.9) are withheld, right figures are shown', () => {
  const m = (s, k, v) => { s.metrics[k].value = v; };
  for (const [t, pe, fpe] of [['BOSCHLTD.NS', 3.498486, 2.8877845], ['BOSCHLTD.BO', 3.3482027, 2.883369]]) {
    const r = row(snap(t, s => { m(s, 'pe', pe); m(s, 'forwardPE', fpe); }));
    assert.equal(r.pe, undefined, t); assert.equal(r.peSt, 'unbekannt'); assert.equal(r.fpe, undefined, t);
    assert.ok(r.aus.includes('pe-implausible'));
    for (const label of ['P/E', 'Forward P/E']) assert.equal(r.aus.filter(a => a.startsWith(label + ' wird nicht gezeigt, weil ')).length, 1, t + ' ' + label);
    // 59,350 / 20 INR as high; a high adjusted for the split only (1/5) is still wrong.
    const right = row(snap(t, s => { m(s, 'pe', pe * 20); m(s, 'forwardPE', fpe * 20); m(s, 'fiftyTwoWeekHigh', 35.2); }));
    assert.ok(right.pe > 60 && right.fpe > 50 && right.d52 > -10 && right.d52 < 0, t);
    assert.ok(!right.aus.some(a => / wird nicht gezeigt/.test(a)), t);
    assert.equal(row(snap(t, s => m(s, 'fiftyTwoWeekHigh', 639.68527975 / 5))).d52, undefined, t);
  }
});

for (const [t, [shares, wrong]] of Object.entries(CHINA)) check(t + ': the count after the bonus issue counts, the old one is corrected', () => {
  const s = snap(t), out = prepareSnapshot(s);
  close(s.marketCap.value / s.price.regularMarketPrice, wrong);
  close(out.marketCap.value, s.price.regularMarketPrice * shares);
  assert.ok(out.marketCap.value / s.marketCap.value > 1.1, 'more than 10 % off');
  assert.ok(guard.table[t].reason.includes(shares.toLocaleString('de-DE')) && guard.table[t].reason.includes(wrong.toLocaleString('de-DE')));
  const right = snap(t, x => { x.marketCap.value = x.price.regularMarketPrice * shares; });
  assert.equal(prepareSnapshot(right).marketCap.source, 'yahoo_quote', 'a right vendor count passes');
});

check('301263.SZ: the snapshot of the evening before is right and unchanged', () => {
  const s = fx.before['301263.SZ'];
  assert.equal(prepareSnapshot(structuredClone(s)).marketCap.value, s.marketCap.value);
});

check('KB Home: the gross margin equal to the operating margin is empty with its sentence; any other value is shown', () => {
  const bad = row(snap('KBH'));
  assert.equal(fx.snapshots.KBH.metrics.grossMargin.value, fx.snapshots.KBH.metrics.operatingMargin.value);
  assert.equal(bad.gm, undefined);
  assert.equal(bad.aus.filter(a => a.startsWith('Bruttomarge wird nicht gezeigt, weil ')).length, 1);
  assert.equal(Math.round(761278 / 4992603 * 1000) / 10, 15.2, 'filed housing gross profit / housing revenues');
  assert.equal(row(snap('KBH', s => { s.metrics.grossMargin.value = 15.6; })).gm, 15.6);
  assert.ok(Math.abs(row(structuredClone(fx.before.KBH)).gm - 17.115) < 0.01, 'the value of the day before');
});

check('table rows: sources with page and quote, an ex-date only where it is one, holds with a recheck date', () => {
  for (const t of [...BOSCH, ...Object.keys(CHINA)]) {
    const r = live[t];
    assert.ok(r.source.page && r.source.quote && r.source.form && r.withholdUnverified === true, t);
    assert.equal(r.quoteFrom, BOSCH.includes(t) ? '2026-12-23' : undefined, t);
  }
  assert.deepEqual(HOLDS.map(h => h.metric).sort(), ['fiftyTwoWeekHigh', 'forwardPE', 'grossMargin', 'pe']);
  for (const h of HOLDS) assert.ok(/^(Abstand zum 52-Wochen-Hoch|P\/E|Forward P\/E|Bruttomarge) wird nicht gezeigt, weil /.test(h.reason), h.caseId);
  // A band stays refused on a metric that does not move with the price.
  const kbh = HOLDS.find(h => h.ticker === 'KBH');
  assert.throws(() => F.validateTable({ ...cases, metricHolds: [{ ...kbh, band: 0.5, recheckBy: '2027-01-10' }] }), /Invalid metric hold/);
});

check('live files unchanged by this test', () => assert.equal(sha(), before));
console.log(`hand-table-zahlen-20261223: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
