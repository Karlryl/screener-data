'use strict';
// Guard for the wrong numbers of the daily run of 23.12.2026, on its real snapshots (tests/fixtures/hand-table-zahlen-20261223.json).
// - Bosch Limited (BOSCHLTD.NS, .BO): 1:5 split and 3:1 bonus, ex 23.12.2026, one share becomes 20. Yahoo had the new price and the
//   old count (0.98 instead of 19.6 bn USD), the old 52-week high (d52 -94.8 %) and, in its live summary, old earnings per share
//   (P/E 3.5, forward P/E 2.9). A quote from before the ex-date must never be multiplied by 20: quoteFrom checks Yahoo's quote time.
// - Four China A-shares (301263, 301086, 300863, 000990): Yahoo fell back to the share count from before the bonus issue of 2026.
// - KB Home: vendor gross margin equal to the operating margin; the filed housing gross margin of the year is 15.2 %.
//   000990.SZ also has a vendor P/E of 57.6; the filed profit of the twelve months to 30.09.2026 gives about 102.
// Break-once: --prove-red drops the new entries, --prove-red-quote only the ex-date check, --prove-red-price only the price limit,
// --prove-red-band narrows the Bosch P/E bands to the first observed value; all must exit 1.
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
if (process.argv.includes('--prove-red-price')) for (const t of BOSCH) delete guard.table[t].maxQuote;
if (process.argv.includes('--prove-red-band')) for (const h of F.table.metricHolds) if (/^boschltdns-(pe|fpe)-/.test(h.caseId)) Object.assign(h, { expectedBadValue: h.metric === 'pe' ? 3.498486 : 2.8877845, band: 0.5 });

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

check('Bosch: an old price is withheld even with a fresh quote time; the empty field explains itself without claiming a computed value', () => {
  // 54,735 INR of an old share x 20 would show 348 bn USD; a price adjusted for one of the two steps only (/4, /5) is old as well.
  for (const t of BOSCH) {
    const at = inr => prepareSnapshot(snap(t, s => { const usd = inr * s.meta.tradingFxRateApplied; s.price.regularMarketPrice = usd; s.marketCap.value = usd * 29496100; }));
    for (const inr of [54735, 54735 / 4, 54735 / 5]) {
      const out = at(inr);
      assert.equal(out.marketCap.value, null, `${t} ${inr}`);
      assert.ok(out.meta.marketCapReason.startsWith('Börsenwert nicht verlässlich: Am 23.12.2026 wurden bei Bosch'), out.meta.marketCapReason);
      assert.doesNotMatch(out.meta.marketCapReason, /berechnet/);
    }
    for (const inr of [2000, 3270, 6000]) assert.equal(at(inr).marketCap.source, 'hand-table:shares', `${t} ${inr}`);
  }
});

check('the hand table refuses a broken ex-date or price limit when it is loaded', () => {
  const file = path.join(ROOT, LIVE[0]), read = fs.readFileSync, id = require.resolve('../lib/market-cap-guard.js'), kept = require.cache[id];
  const load = (t, change) => {
    const j = structuredClone(live); Object.assign(j[t] || j._holds[t], change);
    fs.readFileSync = (p, ...a) => path.resolve(String(p)) === path.resolve(file) ? JSON.stringify(j) : read(p, ...a);
    delete require.cache[id];
    try { require(id); } finally { fs.readFileSync = read; require.cache[id] = kept; }
  };
  const heldOnly = Object.keys(live._holds)[0];
  load('BOSCHLTD.NS', {}); // the unchanged table loads
  for (const quoteFrom of ['2026-02-30', '23.12.2026', '2026-12-23T00:00:00Z', '', null]) assert.throws(() => load('BOSCHLTD.NS', { quoteFrom }), /Invalid market-cap case: BOSCHLTD\.NS/, String(quoteFrom));
  assert.throws(() => load(heldOnly, { quoteFrom: '2026-12-23' }), /Invalid market-cap case/, 'an ex-date on a row that is always withheld');
  for (const maxQuote of [0, -1, '10000', null]) assert.throws(() => load('BOSCHLTD.NS', { maxQuote }), /Invalid market-cap case/, String(maxQuote));
  assert.throws(() => load('301263.SZ', { maxQuote: 100 }), /Invalid market-cap case/, 'a price limit without an ex-date');
});

check('the deadline report names an unproven ex-date in plain German', () => {
  const { drift } = require('../lib/handtabellen-fristen.js');
  const text = change => drift({ tabelle: { 'BOSCHLTD.NS': guard.table['BOSCHLTD.NS'] }, lese: () => snap('BOSCHLTD.NS', change) }).zeilen.join(' ');
  assert.equal(text(() => {}), '');
  assert.match(text(s => { s.marketCap.regularMarketTime = '2026-12-22T10:00:00.000Z'; }), /weil nicht belegt ist, dass der Kurs schon nach dem Aktiensplit vom 23\.12\.2026 gilt/);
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

check('Bosch: P/E and forward P/E stay empty while the vendor earnings are per old share or adjusted for one step only', () => {
  const m = (s, k, v) => { s.metrics[k].value = v; };
  // Vendor earnings per old share on 23.12.2026 in INR, price 3,270 INR. /1 not adjusted, /4 bonus only, /5 split only, /20 right.
  for (const [t, eps, forward] of [['BOSCHLTD.NS', 934.69, 1132.356], ['BOSCHLTD.BO', 975.15, 1132.356]]) for (const part of [1, 4, 5, 20]) {
    const r = row(snap(t, s => { m(s, 'pe', 3270 / (eps / part)); m(s, 'forwardPE', 3270 / (forward / part)); m(s, 'fiftyTwoWeekHigh', 35.2); }));
    const sentences = label => r.aus.filter(a => a.startsWith(label + ' wird nicht gezeigt, weil ')).length;
    if (part === 20) {
      assert.ok(r.pe > 60 && r.fpe > 50 && r.d52 > -10 && r.d52 < 0, t);
      assert.ok(!r.aus.some(a => / wird nicht gezeigt/.test(a)), t);
      continue;
    }
    assert.equal(r.pe, undefined, `${t} EPS/${part}`); assert.equal(r.fpe, undefined, `${t} EPS/${part}`);
    assert.equal(r.peSt, 'unbekannt'); assert.ok(r.aus.includes('pe-implausible'));
    assert.deepEqual([sentences('P/E'), sentences('Forward P/E')], [1, 1], `${t} EPS/${part}`);
  }
  // 59,350 / 20 INR as high is right; a high adjusted for the split only (1/5) is still wrong.
  for (const t of BOSCH) assert.equal(row(snap(t, s => m(s, 'fiftyTwoWeekHigh', 639.68527975 / 5))).d52, undefined, t);
});

check('000990.SZ: the vendor P/E of 57.6 is empty with its sentence, the P/E from the filed profit would be shown', () => {
  const profit = -78142676.41 + 258766098.10 - 103580050.66, right = 4.61 / (profit / 1701332549);
  assert.ok(right > 101 && right < 103, String(right));
  const at = pe => row(snap('000990.SZ', s => { s.metrics.pe.value = pe; }));
  for (const pe of [57.625004, 50, 65]) {
    assert.equal(at(pe).pe, undefined); assert.equal(at(pe).peSt, 'unbekannt', 'the last year was a loss, the last twelve months were not'); assert.equal(at(pe).aus.filter(a => a.startsWith('P/E wird nicht gezeigt, weil ')).length, 1);
  }
  for (const pe of [right, right * 0.8]) assert.ok(Math.abs(at(pe).pe - pe) < 0.01, String(pe));
  assert.equal(row(snap('000990.SZ')).fpe, 16.46, 'the forward P/E is not touched');
});

check('only a reason written as a field sentence reaches the row; other metric holds stay a code', () => {
  const hold = F.table.metricHolds.find(h => h.caseId === 'kbh-grossMargin-20261223'), own = hold.reason;
  try {
    hold.reason = 'Bruttomarge fehlt: Ein anderer Grund.';
    const r = row(snap('KBH'));
    assert.equal(r.gm, undefined); assert.ok(!r.aus.some(a => /Bruttomarge/.test(a)), r.aus.join(' | '));
  } finally { hold.reason = own; }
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
    assert.equal(r.maxQuote, BOSCH.includes(t) ? 10000 : undefined, t);
  }
  assert.deepEqual(HOLDS.map(h => h.metric).sort(), ['fiftyTwoWeekHigh', 'forwardPE', 'grossMargin', 'pe', 'pe']);
  for (const h of HOLDS) assert.ok(/^(Abstand zum 52-Wochen-Hoch|P\/E|Forward P\/E|Bruttomarge) wird nicht gezeigt, weil /.test(h.reason), h.caseId);
  // A band stays refused on a metric that does not move with the price.
  const kbh = HOLDS.find(h => h.ticker === 'KBH');
  assert.throws(() => F.validateTable({ ...cases, metricHolds: [{ ...kbh, band: 0.5, recheckBy: '2027-01-10' }] }), /Invalid metric hold/);
});

check('live files unchanged by this test', () => assert.equal(sha(), before));
console.log(`hand-table-zahlen-20261223: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
