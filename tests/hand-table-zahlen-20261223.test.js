'use strict';
// Guard for the wrong numbers of the daily run of 23.12.2026, on its real snapshots (tests/fixtures/hand-table-zahlen-20261223.json).
// - Bosch Limited (BOSCHLTD.NS, .BO): 1:5 split and 3:1 bonus, ex 23.12.2026, one share becomes 20. Yahoo had the new price and the
//   old count (0.98 instead of 19.6 bn USD). Until a person has checked the vendor's basis (reviewHolds), every ratio that mixes a
//   price with a figure per share or a share count stays empty, whatever its value, and so do the quarterly earnings per share.
//   The same row holds two outputs of the project's own price store (all-time high, step of the last two closes).
//   A quote from before the ex-date must never be multiplied by 20: quoteFrom checks Yahoo's quote time, maxQuote the size.
// - Four China A-shares (301263, 301086, 300863, 000990): Yahoo fell back to the share count from before the bonus issue of 2026.
//   P/S and EV/Sales are delivered separately, so a right market cap does not release them.
// - KB Home: vendor gross margin equal to the operating margin; the filed housing gross margin of the year is 15.2 %.
//   000990.SZ also has a vendor P/E of 57.6; the filed profit of the twelve months to 30.09.2026 gives about 102. Held until review.
// Break-once: --prove-red drops the new entries, --prove-red-quote only the ex-date check, --prove-red-price only the price limit,
// --prove-red-review only the holds until review, --prove-red-china only those of P/S and EV/Sales of the China rows, --prove-red-store only
// the store outputs, --prove-red-text puts the old sentence of 000990.SZ back, --prove-red-expect leaves out the expectations that look at
// the value beside a reason text; all must exit 1.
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
const bewertung = require('../scripts/write-bewertung-export.js');
const { drift, fristen } = require('../lib/handtabellen-fristen.js');
const step = require('../scripts/write-preisschritt-export.js');
const { price12mFor } = require('../lib/price12m.js');
const fx = require('./fixtures/hand-table-zahlen-20261223.json');
const live = JSON.parse(fs.readFileSync(path.join(ROOT, LIVE[0]), 'utf8'));
const cases = JSON.parse(fs.readFileSync(path.join(ROOT, LIVE[1]), 'utf8'));

const BOSCH = ['BOSCHLTD.NS', 'BOSCHLTD.BO'];
const CHINA = { '301263.SZ': [510597000, 425497500], '301086.SZ': [125864200, 90000000], '300863.SZ': [261406192, 188175836], '000990.SZ': [1701332549, 1215237535] };
const KBH = cases.metricHolds.find(h => h.caseId === 'kbh-grossMargin-20261223');
const REVIEW = (cases.reviewHolds || []).filter(h => h.revision === '2026-12-23-zahlen');
if (process.argv.includes('--prove-red')) {
  for (const t of [...BOSCH, ...Object.keys(CHINA)]) delete guard.table[t];
  F.table.metricHolds = F.table.metricHolds.filter(h => h.revision !== '2026-12-23-zahlen');
  F.table.reviewHolds = [];
}
if (process.argv.includes('--prove-red-quote')) for (const t of BOSCH) delete guard.table[t].quoteFrom;
if (process.argv.includes('--prove-red-price')) for (const t of BOSCH) delete guard.table[t].maxQuote;
if (process.argv.includes('--prove-red-review')) F.table.reviewHolds = [];
if (process.argv.includes('--prove-red-china')) F.table.reviewHolds = F.table.reviewHolds.filter(h => !['301263.SZ', '301086.SZ', '300863.SZ'].includes(h.ticker)).map(h => h.ticker === '000990.SZ' ? { ...h, metrics: ['pe'] } : h);
if (process.argv.includes('--prove-red-store')) for (const h of F.table.reviewHolds) delete h.storeFields;
if (process.argv.includes('--prove-red-text')) F.table.reviewHolds.find(h => h.ticker === '000990.SZ').reason = 'P/E wird nicht gezeigt, weil die Quelle mit einem zu hohen Gewinn je Aktie rechnet.';

const snap = (t, change = () => {}) => { const s = structuredClone(fx.snapshots[t]); change(s); return s; };
const row = (s, athEntries = {}) => {
  const feed = buildUniverse({ snapshots: [prepareSnapshot(s)], excluded: new Map([[s.meta.ticker, ['dup-issuer']]]), athEntries, generatedAt: '2026-12-23T10:13:59.813Z' });
  assert.deepEqual(validateUniverse(feed, 1000), []);
  return feed.rows[0];
};
// The valuation row; the fixture leaves out the vendor's earningsHistory, so its quarters are given here.
const OLD_Q4 = [['2025-12-31', 180.43], ['2026-03-31', 192.76], ['2026-09-30', 197.2599]]; // both listings, run 51289911460, per old share
const value = (s, quarters = OLD_Q4) => {
  s.external = { earningsHistory: quarters.map(([q, eps]) => ({ quarter: q + 'T00:00:00.000Z', epsActual: eps })) };
  const warn = console.warn; console.warn = () => {};
  try {
    const feed = bewertung.buildFeed({ snapshots: [prepareSnapshot(s)], generatedAt: '2026-12-23T10:13:59.813Z' });
    assert.deepEqual(bewertung.validate(feed, Buffer.byteLength(JSON.stringify(feed))), []);
    return feed.rows[0];
  } finally { console.warn = warn; }
};
const inr = (s, price, count = 29496100) => { s.price.regularMarketPrice = price * s.meta.tradingFxRateApplied; s.marketCap.value = s.price.regularMarketPrice * count; };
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
  // A size check, not a proof: 54,735 INR of an old share x 20 would show 348 bn USD; adjusted for one of the two steps only (/4, /5) the
  // price is still far above any new one, also from a lower old price (49,000 / 5 = 9,800, review of #248).
  for (const t of BOSCH) {
    const at = price => prepareSnapshot(snap(t, s => inr(s, price)));
    for (const price of [54735, 54735 / 4, 54735 / 5, 49000 / 5, 5001]) {
      const out = at(price);
      assert.equal(out.marketCap.value, null, `${t} ${price}`);
      assert.ok(out.meta.marketCapReason.startsWith('Börsenwert nicht verlässlich: Am 23.12.2026 wurden bei Bosch'), out.meta.marketCapReason);
      assert.doesNotMatch(out.meta.marketCapReason, /berechnet/);
    }
    for (const price of [2000, 3270, 4900]) assert.equal(at(price).marketCap.source, 'hand-table:shares', `${t} ${price}`);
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

// Every field of the filter row that sets a price against a figure per share or a share count.
const PRICE_FIELDS = ['ps', 'evs', 'pe', 'fpe', 'dy', 'po', 'd52'];
const SENTENCE = 'P/S, EV/Sales, P/E, Forward P/E, Dividendenrendite, Ausschüttungsquote, Abstand zum 52-Wochen-Hoch, Abstand zum Allzeithoch und Quartalsgewinne je Aktie werden nicht gezeigt, weil ';
const empty = (r, note) => {
  for (const k of PRICE_FIELDS) assert.equal(r[k], undefined, `${note}: ${k}`);
  assert.deepEqual([r.peSt, r.dySt], ['unbekannt', 'unbekannt'], note);
  assert.equal(r.aus.filter(a => a.startsWith(SENTENCE)).length, 1, note);
  // findash shows a code instead of the sentence, and "KGV unplausibel" would be untrue for a value nobody has checked.
  assert.ok(!r.aus.includes('pe-implausible'), note);
};

check('Bosch: every price ratio stays empty whatever the vendor sends, until a person has checked its basis', () => {
  const m = (s, k, v) => { s.metrics[k].value = v; };
  for (const t of BOSCH) {
    empty(row(snap(t)), t + ' packet of the day');
    // Earnings in INR per old share /1, /4 (bonus only), /5 (split only), /20 (right); 6,000 INR left the former number band (review of #248).
    for (const price of [3270, 4900, 6000]) for (const part of [1, 4, 5, 20]) for (const count of [29496100, 589922000]) empty(row(snap(t, s => {
      inr(s, price, count);
      m(s, 'pe', price / (934.69 / part)); m(s, 'forwardPE', price / (1132.356 / part));
      m(s, 'dividendYield', 270 / part / price * 100); m(s, 'payoutRatio', 28.89 * part);
      m(s, 'fiftyTwoWeekHigh', 639.68527975 / part); m(s, 'priceSales', 0.35); m(s, 'enterpriseToRevenue', 0.41);
    })), `${t} ${price} INR, 1/${part}, ${count}`);
    // A silent vendor is no statement either: neither "Verlust" nor "keine Dividende".
    empty(row(snap(t, s => {
      for (const k of ['pe', 'forwardPE', 'dividendYield', 'payoutRatio', 'fiftyTwoWeekHigh', 'priceSales', 'enterpriseToRevenue']) m(s, k, null);
      m(s, 'dividendStatus', 'keine'); s.annual.annualNetIncome[0] = typeof s.annual.annualNetIncome[0] === 'object' ? { ...s.annual.annualNetIncome[0], value: -1e6 } : -1e6;
    })), t + ' vendor silent');
    // What does not depend on the price per share stays.
    const r = row(snap(t)); assert.ok(r.g > 0 && r.roe > 0 && r.gm > 0 && r.fcf > 0 && r.mc > 19e9, t);
    assert.equal(row(prepareSnapshot(snap(t))).aus.filter(a => a.startsWith(SENTENCE)).length, 1, t + ': a stored hold is held again');
  }
});

check('the company page gets each reason once, however many fields it holds back', () => {
  const twice = (s, name) => { const r = F.financialReasons(prepareSnapshot(s)); assert.equal(new Set(r).size, r.length, name); return r; };
  for (const t of Object.keys(fx.snapshots)) assert.ok(twice(snap(t), t).length > 0, t);
  for (const t of BOSCH) twice(snap(t, s => inr(s, 3270, 589922000)), t + ' new count');
});

check('Bosch: quarterly earnings per share stay empty, also restated ones and quarters after the ex-date', () => {
  for (const t of BOSCH) {
    for (const q of [OLD_Q4, OLD_Q4.map(([d, e]) => [d, e / 20]), OLD_Q4.map(([d, e]) => [d, e / 5]), [['2026-12-31', 228.72]], [['2026-12-31', 11], ['2027-03-31', 10]]]) {
      const v = value(snap(t), q);
      assert.ok(!Object.hasOwn(v, 'q4') && !Object.hasOwn(v, 'ohne'), `${t} ${q}`);
      assert.ok(v.ep > 1.5 && v.ep < 1.6 && v.cp > 1.1 && v.bp > 8, t + ': the yields on the corrected market cap stay');
    }
  }
  assert.equal(value(snap('301263.SZ'), OLD_Q4).q4.length, 3, 'another listing keeps its quarters');
});

check('000990.SZ: the vendor P/E stays empty whatever its value, with its sentence and without "Verlust"', () => {
  const profit = -78142676.41 + 258766098.10 - 103580050.66, right = 4.61 / (profit / 1701332549);
  assert.ok(right > 101 && right < 103, String(right));
  // 76.25 = 6.10 CNY / 0.08 left the former number band while the vendor's earnings were still wrong (review of #248).
  for (const pe of [57.625004, 6.1 / 0.08, 30, right, null]) {
    const r = row(snap('000990.SZ', s => { s.metrics.pe.value = pe; }));
    assert.deepEqual([r.pe, r.peSt], [undefined, 'unbekannt'], String(pe));
    // The sentence must stay true when the vendor's figure is right (review 2 of #248): a person still has to confirm it, the error is dated.
    assert.equal(r.aus.filter(a => a.startsWith('P/S, EV/Sales und P/E werden nicht gezeigt, weil noch niemand geprüft hat, ')).length, 1);
    assert.ok(!r.aus.some(a => /weil (die Quelle|Yahoo) mit einem zu hohen/.test(a)) && r.aus.some(a => a.includes('Am 01.12.2026 kam Yahoo auf ein KGV von 57,6')));
    assert.ok(!r.aus.includes('pe-implausible')); assert.equal(r.fpe, 16.46, 'the forward P/E is not touched');
  }
});

check('China: P/S and EV/Sales stay empty when the market cap turns right, each with one sentence beside the one of the market cap', () => {
  for (const [t, [shares, wrong]] of Object.entries(CHINA)) {
    const says = a => / nicht gezeigt, weil /.test(a) && a.startsWith('P/S');
    // The vendor's own ratio still on the old count: 301263.SZ showed 10.31 instead of 12.37 (review 2 of #248).
    for (const count of [wrong, shares, Math.round(shares * 1.1)]) {
      const s = snap(t, x => {
        x.metrics.priceSales = { value: x.price.regularMarketPrice * wrong / x.metrics.revenueTTM.value, asOf: x.marketCap.asOf };
        x.metrics.enterpriseToRevenue = { value: 1.23, asOf: x.marketCap.asOf };
        x.marketCap.value = x.price.regularMarketPrice * count;
      });
      const out = prepareSnapshot(structuredClone(s)), r = row(s), page = F.financialReasons(out);
      assert.deepEqual([r.ps, r.evs], [undefined, undefined], `${t} ${count}`);
      assert.equal(r.aus.filter(says).length, 1, `${t} ${count}: ${r.aus.join(' | ')}`);
      assert.equal(page.filter(says).length, 1); assert.equal(new Set(page).size, page.length);
      assert.equal(page.some(a => a.startsWith('Börsenwert ')), count !== shares, `${t} ${count}: the market cap has its own reason`);
      assert.equal(row(prepareSnapshot(out)).aus.filter(says).length, 1, t + ': a stored hold is held again');
    }
  }
});

check('Bosch: all-time high and price step from the own store stay empty; other firms keep theirs, existing reason codes only', () => {
  // Closes of prices/history/ on 23.12.2026 (BO really mixes both share bases); the high of 65,000 INR is made up.
  const bars = { 'BOSCHLTD.NS': [54735, 3170], 'BOSCHLTD.BO': [55800, 3073], KBH: [60, 61] };
  const tail = t => step.tailOf([{ date: '2026-12-22', close: bars[t][0] }, { date: '2026-12-23', close: bars[t][1] }], '2026-12-24');
  for (const t of BOSCH) assert.deepEqual(step.stepFor(t, tail(t)), { skip: 'invalid-close' }, t);
  assert.deepEqual(step.stepFor('KBH', tail('KBH')).row, { t: 'KBH', d0: '2026-12-22', c0: 60, d1: '2026-12-23', c1: 61 });
  const feed = step.buildFeed({ tickers: Object.keys(bars), entries: Object.fromEntries(Object.keys(bars).map(t => [t, tail(t)])), generatedAt: '2026-12-24T10:00:00Z', priceStoreUpdatedAt: '2026-12-24T09:00:00Z' });
  assert.deepEqual(step.validate(feed, Buffer.byteLength(JSON.stringify(feed))), []);
  assert.deepEqual([feed.rows.map(r => r.t), feed.skipped['invalid-close']], [['KBH'], 2]);
  const entry = (ath, lastClose) => ({ ath, athDate: '2025-11-03', refDate: '2026-12-22', refClose: lastClose, lastClose, lastDate: '2026-12-23', needsReseed: false });
  const entries = { 'BOSCHLTD.NS': entry(65000, 3170), KBH: entry(80, 61) };
  assert.equal(row(snap('BOSCHLTD.NS'), entries).ath, undefined); assert.equal(row(snap('KBH'), entries).ath, -23.8);
  const board = require('../scripts/write-findash-export.js'), dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pr248-ath-')), own = process.env.FINDASH_ATH_STATE;
  try {
    process.env.FINDASH_ATH_STATE = path.join(dir, 'ath.json'); fs.writeFileSync(process.env.FINDASH_ATH_STATE, JSON.stringify({ entries }));
    const got = Object.fromEntries(Object.keys(bars).map(t => [t, board.athUndKurs(t)]));
    assert.deepEqual([got['BOSCHLTD.NS'].ath, got['BOSCHLTD.NS'].athReason], [null, 'reseed-needed']);
    assert.deepEqual([got['BOSCHLTD.BO'].ath, got['BOSCHLTD.BO'].athReason], [null, 'not-seeded']);
    assert.equal(got.KBH.ath.distancePct, -23.8);
    const errs = []; for (const t of Object.keys(bars)) board.checkKartenFelder(got[t], t, errs); assert.deepEqual(errs, []);
  } finally { if (own === undefined) delete process.env.FINDASH_ATH_STATE; else process.env.FINDASH_ATH_STATE = own; fs.rmSync(dir, { recursive: true, force: true }); }
});

check('Bosch: the 12-month change needs no hold, its jump guard withholds every series that mixes old and new shares', () => {
  const series = Array.from({ length: 400 }, (_, i) => ({ date: new Date(Date.UTC(2025, 10, 19) + i * 864e5).toISOString().slice(0, 10), close: 3000 + 40 * Math.sin(i / 9) }));
  assert.ok(price12mFor(series, '2026-12-23').price12m, 'one basis throughout: shown');
  // 20 = both steps missing, 5 = split missing, 4 = bonus shares missing; from the start to one day before the end.
  for (const part of [4, 5, 20]) for (const at of [40, 200, 380, 399]) {
    const mixed = series.map((b, i) => i < at ? { ...b, close: b.close * part } : b);
    assert.deepEqual(price12mFor(mixed, '2026-12-23'), { price12m: null, price12mReason: 'jump' }, `${part} ${at}`);
  }
});

check('after the review date the fields stay empty, the run log and the deadline report name the case', () => {
  const day = process.env.RUN_DATE_UTC;
  try {
    for (const [t, key, last, after] of [['BOSCHLTD.NS', 'pe', '2027-01-22', '2027-01-23'], ['BOSCHLTD.BO', 'dividendYield', '2027-01-22', '2027-01-23'], ['000990.SZ', 'pe', '2027-04-30', '2027-05-01'], ['301263.SZ', 'priceSales', '2027-04-30', '2027-05-01']]) {
      for (const d of [last, after, '2028-06-01']) {
        process.env.RUN_DATE_UTC = d;
        const { snapshot, events } = F.applyFinancialCases(snap(t));
        assert.equal(snapshot.metrics[key].value, null, `${t} ${d}`);
        assert.equal(events.some(e => e.reasonCode === 'metric-recheck-due' && e.status === 'stale'), d > last, `${t} ${d}`);
      }
      const lines = datum => fristen({ tabelle: {}, universum: [{ t, n: 'Firma AG', mc: 1 }], datum, sourcedAnnualTable: { records: [] } }).zeilen.filter(z => z.includes(t));
      assert.deepEqual(lines('2026-12-24'), [], 'not from day one');
      for (const d of [last, after, '2028-06-01']) {
        assert.equal(lines(d).length, 1, `${t} ${d}`);
        assert.match(lines(d)[0], /^Frist \d\d\.\d\d\.2027 \((heute|seit \d+ Tag(en)? überschritten)\): .*bleiben auch danach leer/);
      }
    }
  } finally { process.env.RUN_DATE_UTC = day; }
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
  // Neither count: nothing is computed, and the text of the empty field must not say so.
  const unknown = prepareSnapshot(snap(t, x => { x.marketCap.value = x.price.regularMarketPrice * shares * 1.1; }));
  assert.equal(unknown.marketCap.value, null); assert.match(unknown.meta.marketCapReason, /^Börsenwert nicht verlässlich: /);
  assert.doesNotMatch(unknown.meta.marketCapReason, /berechnet/);
  assert.match(live[t].source.crossCheck, /not proven complete/); assert.doesNotMatch(live[t].source.crossCheck, /no later announcement/);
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
    assert.equal(r.maxQuote, BOSCH.includes(t) ? 5000 : undefined, t);
  }
  assert.match(KBH.reason, /^Bruttomarge wird nicht gezeigt, weil /);
  assert.deepEqual(REVIEW.map(h => [h.ticker, ...h.listingAliases, h.recheckBy]), [[...BOSCH, '2027-01-22'], ...['000990.SZ', '301263.SZ', '301086.SZ', '300863.SZ'].map(t => [t, '2027-04-30'])]);
  const bosch = REVIEW[0], broken = change => () => F.validateTable({ ...cases, reviewHolds: [{ ...bosch, ...change }] });
  assert.doesNotThrow(broken({}));
  for (const bad of [{ metrics: [], storeFields: undefined }, { metrics: ['pe', 'pe'] }, { metrics: ['beta'] }, { recheckBy: '2027-02-30' }, { recheckBy: '2026-12-23' }, { recheckBy: '2028-01-22' }, { recheckBy: undefined },
    { storeFields: [] }, { storeFields: 'ath' }, { storeFields: ['ath', 'ath'] }, { storeFields: ['price3m'] }, { reason: '' }, { sources: [] }, { ticker: 'PSSA3.SA', listingAliases: [] }, { caseId: KBH.caseId }]) assert.throws(broken(bad), /Invalid review hold/, JSON.stringify(bad));
  assert.throws(() => F.validateTable({ ...cases, reviewHolds: [bosch, { ...bosch, caseId: 'x', ticker: 'BOSCHLTD.BO', listingAliases: [] }] }), /Invalid review hold/, 'one row per listing');
  assert.throws(() => F.validateTable({ ...cases, reviewHolds: {} }), /Invalid review holds/);
});

// The expectations of the next days, measured with the production checker on rows of the production writers.
const { run } = require('../scripts/tageslauf-erwartungen.js');
const EXPECT = path.join(ROOT, 'data-health', 'erwartungen', 'pr248.json');
// Not fulfilled expectations of an export built from the changed snapshots; `tamper` then edits the written rows (u universum, w bewertung, p preisschritt).
const measured = async (change = () => {}, tamper = () => {}) => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pr248-')), write = (p, x) => fs.writeFileSync(path.join(dir, p), JSON.stringify(x));
  try {
    fs.mkdirSync(path.join(dir, 'filter'));
    const all = Object.keys(fx.snapshots), by = rows => t => rows.find(r => r.t === t);
    const u = all.map(t => row(snap(t, s => change(t, s))));
    const w = all.map(t => value(snap(t, s => change(t, s)), BOSCH.includes(t) ? OLD_Q4 : [['2026-09-30', 1.23]])).filter(Boolean);
    const entries = Object.fromEntries(all.map(t => [t, step.tailOf([{ date: '2026-12-22', close: 55800 }, { date: '2026-12-23', close: 3073 }], '2026-12-24')]));
    const p = step.buildFeed({ tickers: all, entries, generatedAt: '2026-12-24T10:13:59.813Z', priceStoreUpdatedAt: '2026-12-24T09:00:00Z' }).rows;
    tamper({ u, w, p, U: by(u), W: by(w) });
    write('index.json', { generated_at: '2026-12-24T10:13:59.813Z', branches: ['industrials'] });
    write('filter/universum.json', { rows: u }); write('filter/bewertung.json', { rows: w }); write('filter/preisschritt.json', { rows: p });
    let erwartungen = EXPECT;
    if (process.argv.includes('--prove-red-expect')) {
      erwartungen = path.join(dir, 'pr248.json');
      write('pr248.json', JSON.parse(fs.readFileSync(EXPECT, 'utf8')).filter(e => !/-zahl-oder-leer$/.test(e.gruppe || '') && !/quartalsgewinn/.test(e.id)));
    }
    const { report } = await run({ exportBase: dir, erwartungen });
    return report.ergebnisse.filter(e => e.urteil !== 'erfüllt').map(e => e.id);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
(async () => {
  const noTime = (t, s) => { if (BOSCH.includes(t)) delete s.marketCap.regularMarketTime; };
  const unknown = (t, s) => { if (CHINA[t]) s.marketCap.value = s.price.regularMarketPrice * CHINA[t][0] * 1.1; };
  const states = {
    'the day itself': () => {},
    'Bosch without a quote time': noTime,
    'Bosch adjusted for the split only': (t, s) => { if (BOSCH.includes(t)) inr(s, 54735 / 5, 147480500); },
    'China with an unknown count': unknown,
    'China with the right count': (t, s) => { if (CHINA[t]) s.marketCap.value = s.price.regularMarketPrice * CHINA[t][0]; },
  };
  const got = {};
  for (const [name, change] of Object.entries(states)) got[name] = await measured(change);
  const silent = await measured(undefined, ({ u }) => u.forEach(r => { if (r.t !== 'KBH') delete r.mc; r.aus = []; }));
  // A wrong number beside the true reason text (review 2 of #248): the text alone must not outvote it.
  const text = t => 'Börsenwert nicht verlässlich: ' + live[t].withheldReason;
  const both = fn => x => BOSCH.forEach(t => fn(x, t));
  const wrong = {
    'Bosch market cap 1e15': [undefined, both(({ U }, t) => { U(t).mc = 1e15; U(t).aus.push(text(t)); }), 'BOSCHNS-boersenwert-zahl-oder-leer', 'BOSCHBO-boersenwert-zahl-oder-leer'],
    'Bosch earnings yield 999 %': [undefined, both(({ U, W }, t) => { W(t).ep = 999; U(t).aus.push(text(t)); }), 'BOSCHNS-gewinnrendite-zahl-oder-leer', 'BOSCHBO-gewinnrendite-zahl-oder-leer'],
    'Bosch earnings yield 999 % beside a held market cap': [noTime, both(({ w }, t) => { w.push({ t, ep: 999 }); }), 'BOSCHNS-gewinnrendite-zahl-oder-leer', 'BOSCHBO-gewinnrendite-zahl-oder-leer'],
    'Bosch quarter 228.72': [undefined, ({ W }) => { W('BOSCHLTD.BO').q4 = [{ q: '2026-12-31', eps: 228.72 }]; }, 'BOSCHBO-quartalsgewinne'],
    'Bosch quarter 197.26': [undefined, ({ W }) => { W('BOSCHLTD.NS').q4 = [{ q: '2026-09-30', eps: 197.26 }]; }, 'BOSCHNS-quartalsgewinne'],
    'Bosch quarter 192.76, an older amount per old share': [undefined, both(({ W }, t) => { W(t).q4 = [{ q: '2026-03-31', eps: 192.76 }]; }), 'BOSCHNS-quartalsgewinne', 'BOSCHBO-quartalsgewinne'],
    'Bosch price step': [undefined, both(({ p }, t) => { p.push({ t, d0: '2026-12-22', c0: 55800, d1: '2026-12-23', c1: 3073 }); }), 'BOSCHNS-tageskurs', 'BOSCHBO-tageskurs'],
    'China market cap 1e15': [unknown, ({ U }) => { U('301263.SZ').mc = 1e15; }, '301263SZ-boersenwert-zahl-oder-leer'],
    'China P/S on the old count': [undefined, ({ U }) => { U('301263.SZ').ps = 10.31; }, '301263SZ-kuv'],
    'KB Home 4.61 beside its sentence': [undefined, ({ U }) => { U('KBH').gm = 4.61; }, 'KBH-bruttomarge-zahl-oder-leer'],
    'KB Home empty without its sentence': [undefined, ({ U }) => { U('KBH').aus = []; }, 'KBH-bruttomarge-zahl-oder-begruendet'],
  };
  const red = {};
  for (const [name, [change, tamper]] of Object.entries(wrong)) red[name] = await measured(change, tamper);
  check('expectations: a value held back with its reason is fine, an empty one without a reason is not', () => {
    for (const name of Object.keys(states)) assert.deepEqual(got[name], [], name);
    assert.ok(silent.length >= 6, 'unexplained gaps: ' + silent.join());
  });
  check('expectations: a wrong number beside the right reason text turns red, and nothing else does', () => {
    for (const [name, [, , ...ids]] of Object.entries(wrong)) {
      for (const id of ids) assert.ok(red[name].some(r => r.startsWith('pr248-' + id)), `${name}: ${id} not red (${red[name].join()})`);
      assert.equal(red[name].length, ids.length, `${name}: ${red[name].join()}`);
    }
  });
check('live files unchanged by this test', () => assert.equal(sha(), before));
console.log(`hand-table-zahlen-20261223: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
})();
