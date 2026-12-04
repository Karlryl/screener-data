'use strict';
// Guard for the renewal of the share-count rows that run out on 2026-12-15 (QH) and 2026-12-31 (source check of 2026-12-04).
// Renewed, each against the newest issuer filing or exchange disclosure:
// - QH: 2,750,940 ordinary shares A+B+C of 12.11.2026 (6-K of 01.12.2026); the escrowed Series A convertible preferred shares stay out.
// - AT1.DE: 1,130,497,513 of 30.09.2026 (9M report). - 2590.HK: 1,278,220,798 of 04.12.2026 (HKEX next day return, buyback netted).
// - GLXY: 385,736,936 class A + B of 06.11.2026 (10-Q cover). - 285A.T: 1,598,768,570 of 30.11.2026 (TDnet notice of 04.12.2026).
// - 8035.T: 2,262,895,610 of 30.11.2026 (30.09. count minus the November buyback).
// - SOFF.OL: 82,346,672 = 82,346,796 issued minus 124 treasury shares (EGM minutes of 24.09.2026; before: issued including treasury).
// - CIFR (10-Q cover count of 30.10.2026) and 003535.KS (capital increase of 08.10.2026): counts unchanged, no later filing changes them;
//   renewed anyway (Codex value check of PR 163), because after reviewBy a withholdUnverified row empties the market cap even when
//   the vendor is right, so letting them run out would take both firms off their boards.
// Values run through the REAL lib/market-cap-guard.js on synthetic snapshots in the key shape of the pull. No wall clock.
// Break-once on test data only: `node tests/hand-table-fristen-20261231.test.js --prove-red` puts the old date back on 2590.HK and must exit 1.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const guard = require('../lib/market-cap-guard.js');

const root = path.resolve(__dirname, '..');
const live = ['configs/share-count-hand-table.json', 'lib/market-cap-guard.js'];
const liveHashes = () => live.map(f => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex'));
const beforeHashes = liveHashes();

const CHECK = '2026-12-04';
// shares, reviewBy, old deadline, first day after the old deadline, USD price and trading FX (1 for USD lines) of the synthetic snapshot.
const ROWS = {
  QH: { shares: 2747618 + 197 + 3125, reviewBy: '2027-01-15', old: '2026-12-15', fx: 1, px: 3.5 },
  'AT1.DE': { shares: 1130497513, reviewBy: '2027-03-31', old: '2026-12-31', fx: 1.05, px: 1.995 },
  '2590.HK': { shares: 218560434 + 965084283 + 94576081, reviewBy: '2027-03-31', old: '2026-12-31', fx: 0.1285, px: 0.7537 },
  GLXY: { shares: 189140238 + 196596698, reviewBy: '2027-03-01', old: '2026-12-31', fx: 1, px: 10.565 },
  '285A.T': { shares: 1598768570, reviewBy: '2027-01-08', old: '2026-12-31', fx: 0.0064, px: 62.36 },
  '8035.T': { shares: 2269837310 - 6941700, reviewBy: '2027-02-15', old: '2026-12-31', fx: 0.0064, px: 54.63 },
  'SOFF.OL': { shares: 82346796 - 124, reviewBy: '2027-03-31', old: '2026-12-31', fx: 0.09, px: 6.498 },
  CIFR: { shares: 456365113, reviewBy: '2027-03-15', old: '2026-12-31', fx: 1, px: 7.015 },
  '003535.KS': { shares: 223091000, reviewBy: '2027-03-31', old: '2026-12-31', fx: 0.00068, px: 3.77 },
};
const UNCHANGED = ['CIFR', '003535.KS'];
// Counts the vendor implied on 2026-12-04 (marketCap / price of the Yahoo quote). Right again everywhere except 2590.HK and 003535.KS.
const SEEN = { QH: 2750940, 'AT1.DE': 1130497482, GLXY: 385736947, '285A.T': 1598174362, '8035.T': 2263569708, 'SOFF.OL': 82346669, CIFR: 456365124 };
const SEEN_WRONG = { '2590.HK': 2153125603, '003535.KS': 318070411 };
const dayAfter = d => new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10);

/** Snapshot whose vendor market cap implies `count` shares on data day `day`, USD after conversion. */
function packet(t, count, day, { fx, px } = ROWS[t]) {
  const ccy = fx === 1 ? 'USD' : 'XXX';
  const asOf = day + 'T09:00:00.000Z';
  return {
    meta: { ticker: t, tradingCurrency: ccy, tradingCurrencyOriginal: ccy, reportingCurrency: 'USD', reportingCurrencyOriginal: ccy,
      ...(fx === 1 ? {} : { fxConverted: true, tradingFxRateApplied: fx, fxRateApplied: fx }), priceCurrency: 'USD', asOf },
    marketCap: { value: px * count, source: 'yahoo_quote', confidence: 0.9, asOf },
    metrics: { priceSales: 3.1, enterpriseValue: 1e9, enterpriseToRevenue: 3.2, enterpriseToEbitda: 12, forwardPE: 9.5 },
    price: { regularMarketPrice: px, currencyUnit: 'USD', currency: ccy },
  };
}
function quiet(fn) {
  const warn = console.warn; console.warn = () => {};
  try { return fn(); } finally { console.warn = warn; }
}
function expectCorrects(t, wrong, day) {
  const s = packet(t, wrong, day);
  const out = quiet(() => guard.prepareMarketCap(s));
  assert.equal(out.marketCap.source, 'hand-table:shares', `${t}: the correction does not apply on ${day}`);
  assert.ok(Math.abs(out.marketCap.value / (s.price.regularMarketPrice * ROWS[t].shares) - 1) < 1e-9, t);
  assert.equal(out.meta.marketCapReason, guard.table[t].reason, t);
}

if (process.argv.includes('--prove-red')) {
  guard.table['2590.HK'].reviewBy = '2026-12-31'; // the old date back on one row
  expectCorrects('2590.HK', guard.table['2590.HK'].wrongShares[0], '2027-01-01');
  console.log('hand-table-fristen-20261231: --prove-red did NOT fire');
  process.exit(0);
}

test('the nine rows are renewed with the check of 2026-12-04 and its evidence', () => {
  for (const [t, want] of Object.entries(ROWS)) {
    const row = guard.table[t], r = row.renewal;
    assert.equal(row.withholdUnverified, true, t);
    assert.equal(row.shares, want.shares, t + ': count');
    assert.equal(row.reviewBy, want.reviewBy, t);
    assert.ok(row.reviewBy > want.old, t);
    assert.equal(row.verifiedAt, CHECK, t);
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(row.sharesAsOf) && row.sharesAsOf <= CHECK, t + ': sharesAsOf');
    assert.ok(r && r.checkedAt === CHECK && r.previousReviewBy === want.old, t + ': renewal record');
    assert.equal(r.newestCount, row.shares, t); assert.equal(r.newestCountAsOf, row.sharesAsOf, t);
    assert.ok(r.source.url.startsWith('https://') && r.source.quote && r.source.page && r.vendorSeen && r.reviewByReason, t);
    assert.ok(!/yahoo|finance\.|marketscreener|investing\.com/i.test(r.source.url), t + ': the source is the issuer or the exchange');
    // The reason names the exact count; only 003535.KS is an approximation whose text prints the rounded equivalents, pinned as printed.
    const printed = t === '003535.KS' ? 'aus 223,1 Mio. Gegenwerten' : 'aus ' + row.shares.toLocaleString('de-DE') + ' ';
    assert.ok(row.reason.includes(printed), t + ': the reason names the count as ' + printed);
    assert.doesNotMatch(row.reason, /[–—]| - |kauf|verkauf/i, t);
  }
  // A changed count names the old one; an unchanged one does not.
  for (const t of Object.keys(ROWS)) assert.equal('previousShares' in guard.table[t].renewal, !UNCHANGED.includes(t), t);
  assert.equal(guard.table['SOFF.OL'].renewal.previousShares, 82346796);
  assert.equal(guard.table.GLXY.renewal.previousShares, 388479988);
  assert.equal(guard.table['8035.T'].renewal.previousShares, 2280791810);
});

test('QH counts the ordinary shares only; a vendor count with the escrowed preferred shares is not confirmed', () => {
  assert.equal(guard.table.QH.shares, 2750940);
  assert.match(guard.table.QH.renewal.source.quote, /2,747,618 Class A ordinary shares/);
  const withPreferred = packet('QH', 23141565, '2026-12-16');
  const out = quiet(() => guard.prepareMarketCap(withPreferred));
  assert.equal(out.marketCap.value, null, 'a count 8.4 times the ordinary shares must be re-verified, not shown');
});

test('after the old deadline each renewed row still corrects every known wrong vendor count', () => {
  for (const t of Object.keys(ROWS)) for (const wrong of guard.table[t].wrongShares) expectCorrects(t, wrong, dayAfter(ROWS[t].old));
  for (const [t, wrong] of Object.entries(SEEN_WRONG)) expectCorrects(t, wrong, '2027-01-01'); // the vendor counts of 2026-12-04
});

test('the vendor counts seen on 2026-12-04 are confirmed, not multiplied', () => {
  for (const [t, seen] of Object.entries(SEEN)) {
    const s = packet(t, seen, dayAfter(ROWS[t].old));
    const out = quiet(() => guard.prepareMarketCap(s));
    assert.notEqual(out.marketCap.source, 'hand-table:shares', t);
    assert.equal(out.marketCap.value, s.marketCap.value, t);
  }
});

test('CIFR and 003535.KS keep their counts and stay shown after 31.12.2026, withheld only after the new deadline', () => {
  for (const t of UNCHANGED) {
    const row = guard.table[t];
    assert.equal(row.shares, row.renewal.newestCount, t);
    const after = quiet(() => guard.prepareMarketCap(packet(t, row.wrongShares[0], '2027-01-01')));
    assert.equal(after.marketCap.source, 'hand-table:shares', t + ': still corrected on 01.01.2027');
    const expired = quiet(() => guard.prepareMarketCap(packet(t, row.shares, dayAfter(row.reviewBy))));
    assert.equal(expired.marketCap.value, null, t + ': the new date still ends the row');
  }
});

test('break-once: with the old date back on 2590.HK the first day after it is red', () => {
  const child = spawnSync(process.execPath, [__filename, '--prove-red'], { cwd: root, encoding: 'utf8' });
  assert.equal(child.status, 1, child.stdout);
  assert.match(child.stderr, /2590\.HK: the correction does not apply on 2027-01-01/);
});

test('live files stayed unchanged', () => assert.deepEqual(liveHashes(), beforeHashes));
