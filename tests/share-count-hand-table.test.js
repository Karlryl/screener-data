'use strict';
// Guard for the share-count hand table (Tag 1397, W2 2026-10-02).
//
// FINDING: Yahoo prices some USD lines with a wrong share count. On 2026-10-01 (run 36839128456):
// ABTC 8.48 x 121,819,713 = 1.03 bn (issuer: 72,819,713 after the 1-for-15 reverse split -> 0.62 bn),
// ANDG 54.40 x 18,540,410 Class A only = 1.01 bn (issuer: 112,887,382 Class A + B -> 6.14 bn),
// JBS flips between 1,070,910,8xx (right) and 3,289,363,7xx (17.09., 22.09.: 39.7 bn instead of 12.9 bn).
// lib/ads-hand-table.js applyShareCountTable() corrects only while the vendor value carries a known wrong
// count, confirms the right count untouched and leaves anything else as 'stale'. This guard runs the lib on
// synthetic snapshots in the real key shape, against the REAL configs/share-count-hand-table.json:
//   presence  - every row corrects its recorded wrong state to price x issuer count (delete a row -> red)
//   absence   - right count, rows not in the table: byte-identical; never double-corrected
//   drift     - a vendor count that is neither: Yahoo value kept, stale stamped, price-only refuses
//   break-once on test data: a lib copy without the drift check (full-line anchor) must turn the drift case red
// No wall clock: every date is a fixed string.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Module, createRequire } = require('module');
const lib = require('../lib/ads-hand-table.js');
const { loadShareCountTable, applyShareCountTable, loadAdsHandTable, DERIVED_FIELDS, SHARES_PROVENANCE } = lib;

const LIB_FILE = path.join(__dirname, '..', 'lib', 'ads-hand-table.js');
const LIVE = ['lib/ads-hand-table.js', 'configs/share-count-hand-table.json', 'configs/ads-hand-table.json'];
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', f))).digest('hex');
const hashes = LIVE.map((f) => [f, sha(f)]);

let ok = 0, fail = 0, breaks = 0;
function pruefe(name, fn) {
  try { fn(); ok++; }
  catch (e) { fail++; console.error('FAIL ' + name + ': ' + (e && e.message)); }
}

const AS_OF = '2026-10-01T09:35:06.929Z';
const m = (value) => ({ value, source: 'yahoo_quoteSummary', confidence: 0.9, asOf: '2026-09-29T09:17:47.553Z' });
// Snapshot leg in the real key shape; mcap = price x the count the vendor used.
function leg({ ticker, px, vendorShares, mcap = px * vendorShares }) {
  return {
    identifier: { primary: 'ISIN', value: 'TICKER:' + ticker },
    meta: { ticker, exchangeName: 'NasdaqGS', tradingCurrency: 'USD', sharesOutstanding: vendorShares,
      impliedSharesOutstanding: vendorShares, asOf: AS_OF, priceCurrency: 'USD' },
    marketCap: { value: mcap, source: 'yahoo_quote', confidence: 0.9, asOf: AS_OF },
    metrics: { priceSales: m(5.1), enterpriseValue: m(1.2e9), enterpriseToRevenue: m(4.4),
      enterpriseToEbitda: m(-12.0), forwardPE: m(18.5), sbcRatio: null },
    price: { regularMarketPrice: px, currencyUnit: 'USD', currency: 'USD' },
    _pullMode: 'price-only',
  };
}
// Recorded wrong vendor states (stored snapshots / board-history) and the issuer count each row must land on.
const WRONG = {
  QH: { px: 3.575, vendorShares: 88028561135, mcap: 314702102528, issuer: 2750940 }, // 04.12.2026: ordinary count of 12.11.2026 (was 2,750,893)
  '3018.TW': { px: 0.344654717, vendorShares: 75377715000, mcap: 25979284651.183506, issuer: 75377715 },
  ABTC: { px: 8.48, vendorShares: 121819713, mcap: 1033031104, issuer: 72822306 }, // 05.12.2026: 10-Q cover of 02.11.2026 (was 72,819,713)
  ANDG: { px: 54.4, vendorShares: 18540410, mcap: 1008598336, issuer: 114075704 }, // 05.12.2026: 10-Q cover of 05.11.2026 (was 112,887,382)
  JBS: { px: 12.029999732971191, vendorShares: 3289363863, mcap: 39571046400, issuer: 1071859412 }, // 05.12.2026: 10-Q cover of 30.09.2026 (was 1,070,929,187)
  // Snapshots of run 39918190374 (2026-10-23), USD price after conversion: pre-split counts after the
  // 1:5 (TEL) and 1:3 (Kioxia) splits of 2026-10-01, and Lindt registered + participation counted 1:1.
  '8035.T': { px: 60.22362584, vendorShares: 453967442, mcap: 27339565394.16052, issuer: 2262895610 }, // 04.12.2026: November buyback deducted (was 2,280,791,810)
  '285A.T': { px: 81.2172074, vendorShares: 532635175, mcap: 43259141448.56342, issuer: 1598768570 }, // 04.12.2026: outstanding excluding treasury of 30.11.2026 (04.11.2026: 1,597,905,534 = 1,646,307,702 minus 48,402,168)
  'LISN.SW': { px: 105231.18462, vendorShares: 1086190, mcap: 114301055775.69977, issuer: 229956 },
  // Snapshots of run 41027769596 (2026-10-30): Fastned at twice its share count, ISA Energia with all classes at the ON price,
  // Toppan with the pre-split count against a post-split price.
  'FAST.AS': { px: 37.01837299, vendorShares: 38933085, mcap: 1441239431.6594176, issuer: 19752877 },
  // ISAE3.SA left the table on 19.12.2026 for the class sum (configs/mcap-class-sum.json, tests/mcap-class-sum-isae3-20261219.test.js;
  // guard below): the row froze the ON/PN price ratio and showed 4.5 % above the class sum on 19.12.2026.
  '7911.T': { px: 13.5302723875, vendorShares: 280554025, mcap: 3795972378.0951247, issuer: 554280310 }, // 04.12.2026: October and November buybacks deducted (was 561,108,010)
  // JOJO.BO left the table on 13.12.2026: its 1:5 split took effect (record date 11.12.2026), the vendor price fell from
  // 143.95 to 28.79 INR the same day, and the row's wrong count 689,614,000 is now the right one (guard below).
  // Ranks 11 to 25 of 30.10.2026: no filing supports the vendor count (Geekplus, Solstad); all classes at one price (InnoCare, Hanwha).
  '2590.HK': { px: 0.7749991168, vendorShares: 2214575158, mcap: 1716293791.4556415, issuer: 1278220798 }, // 04.12.2026: buyback to 04.12.2026 netted (was 1,281,656,998)
  'SOFF.OL': { px: 7.639278149, vendorShares: 108605000, mcap: 829663826.409513, issuer: 82346672 }, // 04.12.2026: issued 82,346,796 minus 124 treasury shares (EGM minutes 24.09.2026)
  '003535.KS': { px: 4.318488288, vendorShares: 318070388, mcap: 1373583284.875775, issuer: 223091000 },
  // Check of 01.11.2026, snapshots of run 41184535364: Galaxy Digital with a count no report carries. The A and H rows of that check,
  // InnoCare and the Shandong Gold A line of #111 (600547.SS) left this table on 07.11.2026 for the class sum (configs/mcap-class-sum.json, tests/mcap-class-sum.test.js).
  // PR 89: the home line of Aroundtown, shown once the fixed home listing holds (snapshot of run 41184535364).
  "AT1.DE": { px: 1.6179097851000002, vendorShares: 1035531042, mcap: 1675395805.785152, issuer: 1130497513 }, // 04.12.2026: count of 30.09.2026 (was 1,129,930,393)
  "GLXY": { px: 16, vendorShares: 589297344, mcap: 9428757504, issuer: 385736936 }, // 04.12.2026: 10-Q cover count of 06.11.2026 (was 388,479,988)
  // 22.12.2026, tests/hand-table-boersenwerte-20261222.test.js
  "CSR": { px: 58.3, vendorShares: 34501025, mcap: 2011409664, issuer: 16823940 },
  "OPFI": { px: 5.72, vendorShares: 143367782, mcap: 820063680, issuer: 84729541 },
  "CNH": { px: 11.52, vendorShares: 1605846468, mcap: 18499352576, issuer: 1235413682 },
  "1CNHI.MI": { px: 12.461325424, vendorShares: 1605846468, mcap: 20010977302.60828, issuer: 1235413682 },
  "37C.DE": { px: 11.479782667999999, vendorShares: 1605846468, mcap: 18434768899.25243, issuer: 1235413682 },
  "CNHI.VI": { px: 11.501120553999998, vendorShares: 1605846468, mcap: 18469034061.82543, issuer: 1235413682 },
  "CIFR": { px: 7.29, vendorShares: 415030722, mcap: 3025573888, issuer: 456365113 },
  'BOSCHLTD.NS': { px: 33.217586335, vendorShares: 29496100, mcap: 979789223.9613543, issuer: 589922000 }, // 23.12.2026: 1:5 split and 3:1 bonus issue, new price with the old count
  'BOSCHLTD.BO': { px: 33.0689955112, vendorShares: 29496100, mcap: 975406396.602835, issuer: 589922000 },
  '301263.SZ': { px: 2.4823964672, vendorShares: 425497500, mcap: 1056253433.5163597, issuer: 510597000 }, // 23.12.2026: count from before the bonus issue of 2026, also the next three
  '301086.SZ': { px: 13.398078528800001, vendorShares: 90000000, mcap: 1205827062.8181608, issuer: 125864200 },
  '300863.SZ': { px: 5.18409118, vendorShares: 188175836, mcap: 975520706.4657921, issuer: 261406192 },
  '000990.SZ': { px: 0.6683375104000001, vendorShares: 1215237535, mcap: 812188795.7470413, issuer: 1701332549 },
  // 29.12.2026: splits and free shares, new price with the old count (run 52491796363 unless marked).
  '6856.T': { px: 24.811519265999998, vendorShares: 42021556, mcap: 1042618641.218224, issuer: 210107660 },
  '9104.T': { px: 15.158498769, vendorShares: 342327947, mcap: 5189177760.828161, issuer: 1026940542 },
  '6305.T': { px: 10.8972831645, vendorShares: 206760796, mcap: 2253130938.4169226, issuer: 620282643 },
  '6465.T': { px: 16.454989746, vendorShares: 138068506, mcap: 2271915856.7920923, issuer: 276139110 },
  '6507.T': { px: 22.703953364999997, vendorShares: 28214722, mcap: 640585740.1750733, issuer: 84993939 }, // removed below the size floor in that run
  '6490.T': { px: 20.430485774999998, vendorShares: 22868028, mcap: 467204928.1542881, issuer: 68604081 }, // removed below the size floor in that run
  'VHM.VN': { px: 1.84828656, vendorShares: 4107412002, mcap: 7591674399.925731, issuer: 8214824008 }, // free shares of August 2026, the vendor count flips
  'LICI.NS': { px: 4.313002788, vendorShares: 6324997701, mcap: 27279732718.50659, issuer: 12649995402 }, // free shares of June 2026, the vendor count flips; constructed from the count of 26.12. and the price of 29.12.
  'LICI.BO': { px: 4.301247825, vendorShares: 6324997701, mcap: 27205382604.55625, issuer: 12649995402 }, // constructed, as above
  'HRIBF': { px: 26.4, vendorShares: 42021555, mcap: 1109369052.0, issuer: 210107660 }, // constructed: first quote after the split with the old count, also the next two lines and BCM.VN
  'MSLOF': { px: 15.1, vendorShares: 342327945, mcap: 5169151969.5, issuer: 1026940542 },
  'HTCMF': { px: 11.4, vendorShares: 206760801, mcap: 2357073131.4, issuer: 620282643 },
  'BCM.VN': { px: 0.9, vendorShares: 1035000000, mcap: 931500000.0, issuer: 1179900000 },
};
const TABLE = loadShareCountTable();
const unveraendert = (snap, ticker, table = TABLE) => {
  const vorher = JSON.stringify(snap);
  const r = applyShareCountTable(snap, ticker, snap.price.regularMarketPrice, table);
  assert.strictEqual(JSON.stringify(snap), vorher, `${ticker} changed (status ${r.status})`);
  return r;
};
const bleibtStale = (snap, ticker, apply = applyShareCountTable) => {
  const vorher = JSON.stringify(snap);
  const r = apply(snap, ticker, snap.price.regularMarketPrice, TABLE);
  assert.strictEqual(r.status, 'stale', `${ticker}: expected stale, got ${r.status}`);
  assert.ok(typeof snap.meta._shareCountHandTableStale === 'string' && snap.meta._shareCountHandTableStale, 'stale row not stamped');
  delete snap.meta._shareCountHandTableStale;
  assert.strictEqual(JSON.stringify(snap), vorher, `${ticker}: stale row changed more than the stamp`);
};

// 07.11.2026 (blind review of #122): a row of a listing with an exchange suffix (non-USD quote) needs withholdUnverified;
// without it the full-pull write site compares the native quote with the USD market cap, the row goes stale and Yahoo's
// value stays (JOJO.BO: 806 M instead of 161 M USD). Broken once on a copy.
const suffixRowsCarryFlag = table => Object.entries(table).filter(([k, v]) => !k.startsWith('_') && v && v.shares && /\.[A-Z]+$/.test(k))
  .every(([, v]) => v.withholdUnverified === true);
pruefe('every row of a suffixed (non-USD) listing carries withholdUnverified', () => {
  assert.ok(suffixRowsCarryFlag(TABLE), 'a suffixed row without withholdUnverified');
  const copy = structuredClone(TABLE); delete copy['7911.T'].withholdUnverified;
  assert.equal(suffixRowsCarryFlag(copy), false, 'break-once: the guard sees a row without the flag');
  breaks++;
});
// 13.12.2026: JOJO.BO after its split. Vendor state of 12.12.2026: 28.80 INR (about 0.3067 USD at the 07.11.2026 rate
// 109.80 INR = 1.1692 USD) x 689,614,000 shares. The retired row (wrongShares 689,614,000) would divide that by five.
pruefe('JOJO.BO stays out of the table after its 1:5 split (record date 11.12.2026)', () => {
  assert.ok(!TABLE['JOJO.BO'], 'JOJO.BO is back in the table: after the split the vendor count 689,614,000 is right');
  const px = 28.8 * (1.1692045314 / 109.8);
  const s = leg({ ticker: 'JOJO.BO', px, vendorShares: 689614000 });
  assert.strictEqual(unveraendert(s, 'JOJO.BO').status, 'no-row');
  // Break-once on a copy: the retired row back in the table corrects the right post-split value to one fifth.
  const copy = structuredClone(TABLE);
  copy['JOJO.BO'] = { shares: 137922800, sharesAsOf: '2026-10-13', validFrom: '2026-10-13', reviewBy: '2026-11-30',
    wrongShares: [689614000], withholdUnverified: true };
  const s2 = leg({ ticker: 'JOJO.BO', px, vendorShares: 689614000 });
  assert.strictEqual(applyShareCountTable(s2, 'JOJO.BO', px, copy).status, 'corrected', 'break-once: the retired row would not act');
  assert.ok(Math.abs(s2.marketCap.value / (px * 689614000) - 0.2) < 1e-9, 'break-once: the retired row would not cut the value to a fifth');
  breaks++;
});
// 19.12.2026: ISA Energia (ON ISAE3.SA, PN ISAE4.SA) is valued by the class sum in the merge job. A share-count row would
// correct the ON line at pull time with a frozen price ratio again. Vendor state of 19.12.2026 (run 50462063286): 6.3840658 USD
// x 703,327,719 implied shares (all classes at the ON price).
pruefe('ISAE3.SA stays out of the table; the class sum values both classes', () => {
  assert.ok(!TABLE['ISAE3.SA'], 'ISAE3.SA is back in the table: the class sum (configs/mcap-class-sum.json) values it');
  const s = leg({ ticker: 'ISAE3.SA', px: 6.3840658, vendorShares: 703327719 });
  assert.strictEqual(unveraendert(s, 'ISAE3.SA').status, 'no-row');
  // Break-once on a copy: the retired row back in the table corrects the vendor value with the ratio of 03.12.2026.
  const copy = structuredClone(TABLE);
  copy['ISAE3.SA'] = { shares: 598235567, sharesAsOf: '2026-12-04', validFrom: '2026-10-30', reviewBy: '2027-01-04',
    wrongShares: [703327748, 660801338], withholdUnverified: true };
  const s2 = leg({ ticker: 'ISAE3.SA', px: 6.3840658, vendorShares: 703327748 });
  assert.strictEqual(applyShareCountTable(s2, 'ISAE3.SA', 6.3840658, copy).status, 'corrected', 'break-once: the retired row would not act');
  breaks++;
});
pruefe('presence: every recorded wrong state is corrected to price x issuer count', () => {
  for (const t of Object.keys(WRONG)) assert.ok(TABLE[t], `required table row ${t} missing`);
  for (const t of Object.keys(TABLE)) {
    const w = WRONG[t];
    assert.ok(w, `table row ${t} has no recorded wrong-state fixture in this guard`);
    assert.strictEqual(TABLE[t].shares, w.issuer, `${t}: issuer count changed without updating the guard`);
    const s = leg({ ticker: t, ...w });
    assert.strictEqual(applyShareCountTable(s, t, w.px, TABLE).status, 'corrected', t);
    assert.ok(Math.abs(s.marketCap.value / (w.px * w.issuer) - 1) < 1e-9, `${t} ${s.marketCap.value} vs ${w.px * w.issuer}`);
    assert.strictEqual(s.marketCap.source, SHARES_PROVENANCE);
    assert.strictEqual(s.marketCap.yahooValue, w.mcap);
    assert.strictEqual(s.marketCap.vendorImpliedShares, Math.round(w.mcap / w.px), `${t}: vendorImpliedShares not stored`);
    for (const f of DERIVED_FIELDS) assert.strictEqual(s.metrics[f], null, f + ' not blanked to null');
    assert.deepStrictEqual(s.metrics.forwardPE, m(18.5), 'a field not derived from marketCap was touched');
    assert.ok(!('_shareCountHandTableStale' in s.meta));
  }
});

// 05.12.2026: the vendor's Class A count of ANDG grew 18,540,410 -> 19,729,661 (6.4 %) and the row stopped correcting; the
// second recorded wrong state (snapshot of run 47534897135) must be corrected too.
pruefe('presence: ANDG second wrong state (new Class A count, 05.12.2026) is corrected to price x issuer count', () => {
  const s = leg({ ticker: 'ANDG', px: 53.63, vendorShares: 19729661, mcap: 1058101696 });
  assert.strictEqual(applyShareCountTable(s, 'ANDG', 53.63, TABLE).status, 'corrected');
  assert.ok(Math.abs(s.marketCap.value / (53.63 * TABLE.ANDG.shares) - 1) < 1e-9, String(s.marketCap.value));
});

pruefe('presence: ABTC lands below the daily pull floor of 800 m USD (leaves the universe), ANDG near 6.2 bn', () => {
  const a = leg({ ticker: 'ABTC', ...WRONG.ABTC }); applyShareCountTable(a, 'ABTC', 8.48, TABLE);
  assert.ok(a.marketCap.value < 8e8, String(a.marketCap.value));
  const n = leg({ ticker: 'ANDG', ...WRONG.ANDG }); applyShareCountTable(n, 'ANDG', 54.4, TABLE);
  assert.ok(Math.abs(n.marketCap.value / 6.2057e9 - 1) < 0.001, String(n.marketCap.value));
});

pruefe('absence: JBS on a right day (1,070,910,861 vendor count) is confirmed and byte-identical', () => {
  assert.strictEqual(unveraendert(leg({ ticker: 'JBS', px: 11.29, vendorShares: 1070910861, mcap: 12090583040 }), 'JBS').status, 'confirmed');
});

pruefe('absence: rows not in the table stay byte-identical (PSEC, HSAI, Z98.DE)', () => {
  assert.strictEqual(unveraendert(leg({ ticker: 'PSEC', px: 2.08, vendorShares: 512746556, mcap: 1110339072 }), 'PSEC').status, 'no-row');
  assert.strictEqual(unveraendert(leg({ ticker: 'HSAI', px: 16.25, vendorShares: 1257137688 }), 'HSAI').status, 'no-row');
  assert.strictEqual(unveraendert(leg({ ticker: 'Z98.DE', px: 11.4, vendorShares: 3289363700 }), 'Z98.DE').status, 'no-row');
});

pruefe('absence: already corrected (price-only without a new Yahoo mcap) -> not corrected again', () => {
  const s = leg({ ticker: 'ABTC', ...WRONG.ABTC });
  applyShareCountTable(s, 'ABTC', 8.48, TABLE);
  assert.strictEqual(unveraendert(s, 'ABTC').status, 'already-corrected');
});

pruefe('drift: a vendor count that is neither the issuer count nor a known wrong one -> stale, Yahoo value kept', () => {
  bleibtStale(leg({ ticker: 'ABTC', px: 8.48, vendorShares: 130000000 }), 'ABTC');
  bleibtStale(leg({ ticker: 'JBS', px: 11.29, vendorShares: 2200000000 }), 'JBS');
  // A non-USD line: marketCap in USD, raw price in local currency -> implied count off by the FX factor.
  bleibtStale(leg({ ticker: 'ANDG', px: 54.4 * 5.3, vendorShares: 18540410, mcap: 1008598336 }), 'ANDG');
  const s = leg({ ticker: 'ABTC', ...WRONG.ABTC }); s.price.regularMarketPrice = null;
  bleibtStale(s, 'ABTC');
});

pruefe('3 % tolerance is pinned: wrong count x 1.02 corrects, x 1.04 stays', () => {
  const nah = leg({ ticker: 'ABTC', px: 8.48, vendorShares: 121819713 * 1.02 });
  assert.strictEqual(applyShareCountTable(nah, 'ABTC', 8.48, TABLE).status, 'corrected');
  bleibtStale(leg({ ticker: 'ABTC', px: 8.48, vendorShares: 121819713 * 1.04 }), 'ABTC');
});

pruefe('stale row: a Yahoo-sourced value loses the stamps of an earlier correction', () => {
  const s = leg({ ticker: 'ABTC', px: 8.48, vendorShares: 130000000 });
  Object.assign(s.marketCap, { yahooValue: 1033031104, vendorImpliedShares: 121819713 });
  assert.strictEqual(applyShareCountTable(s, 'ABTC', 8.48, TABLE).status, 'stale');
  assert.ok(!('yahooValue' in s.marketCap) && !('vendorImpliedShares' in s.marketCap), JSON.stringify(s.marketCap));
});

// Review round 2: a stamp from an earlier stale run must go once the row confirms or corrects again.
pruefe('a stale stamp from an earlier run is removed on the confirmed and on the corrected path', () => {
  const c = leg({ ticker: 'JBS', px: 11.29, vendorShares: 1070910861, mcap: 12090583040 });
  c.meta._shareCountHandTableStale = 'earlier run';
  assert.strictEqual(applyShareCountTable(c, 'JBS', 11.29, TABLE).status, 'confirmed');
  assert.ok(!('_shareCountHandTableStale' in c.meta), 'confirmed row kept the stale stamp');
  const k = leg({ ticker: 'ABTC', ...WRONG.ABTC });
  k.meta._shareCountHandTableStale = 'earlier run';
  assert.strictEqual(applyShareCountTable(k, 'ABTC', 8.48, TABLE).status, 'corrected');
  assert.ok(!('_shareCountHandTableStale' in k.meta), 'corrected row kept the stale stamp');
});

// Review round 2: a row cannot see issuance on its own (ABTC would be over-corrected if its true count reached
// the vendor's wrong one). Each row carries reviewBy (next periodic filing); a data day past it keeps the row
// applied (fail-safe against the known wrong value) but reports reviewOverdue, which the pull turns into ::warning::.
pruefe('reviewBy: every row has one; a data day past it reports reviewOverdue, the value is still applied', () => {
  for (const [t, r] of Object.entries(TABLE)) assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(r.reviewBy || ''), `${t}: reviewBy missing`);
  const late = (t, w, day) => { const s = leg({ ticker: t, ...w }); s.marketCap.asOf = day; return [s, applyShareCountTable(s, t, w.px, TABLE)]; };
  const rb = TABLE.ABTC.reviewBy;
  const [s1, r1] = late('ABTC', WRONG.ABTC, rb + 'T09:00:00.000Z');
  assert.strictEqual(r1.status, 'corrected'); assert.ok(!r1.reviewOverdue, 'reviewBy day itself is not overdue');
  const [s2, r2] = late('ABTC', WRONG.ABTC, '2099-01-01T09:00:00.000Z');
  assert.strictEqual(r2.status, 'corrected'); assert.strictEqual(r2.reviewOverdue, true);
  assert.strictEqual(s2.marketCap.value, s1.marketCap.value, 'overdue row must still correct');
  const [, r3] = late('JBS', { px: 11.29, vendorShares: 1070910861, mcap: 12090583040 }, '2099-01-01T09:00:00.000Z');
  assert.strictEqual(r3.status, 'confirmed'); assert.strictEqual(r3.reviewOverdue, true);
  const [, r4] = late('ABTC', WRONG.ABTC, undefined);
  assert.strictEqual(r4.reviewOverdue, true, 'a marketCap without asOf must not count as reviewed');
});

pruefe('wiring: a stale or overdue share-count row raises a ::warning:: in the pull log, a fresh row does not', () => {
  const py = require('../pull-yahoo.js');
  const seen = [], orig = { warn: console.warn, log: console.log };
  const grab = (fn) => { seen.length = 0; console.warn = (...a) => seen.push(a.join(' ')); console.log = (...a) => seen.push(a.join(' '));
    try { return fn(); } finally { console.warn = orig.warn; console.log = orig.log; } };
  const warns = () => seen.filter((l) => l.startsWith('::warning::'));
  grab(() => py._applyAdsHandTable(leg({ ticker: 'ABTC', px: 8.48, vendorShares: 130000000 }), 'ABTC', 8.48));
  assert.ok(warns().some((l) => /ABTC/.test(l) && /share-count hand table/.test(l) && /STALE/.test(l)), JSON.stringify(seen));
  const late = leg({ ticker: 'ABTC', ...WRONG.ABTC }); late.marketCap.asOf = '2099-01-01T09:00:00.000Z';
  grab(() => py._applyAdsHandTable(late, 'ABTC', 8.48));
  assert.ok(warns().some((l) => /ABTC/.test(l) && /reviewBy/.test(l)), JSON.stringify(seen));
  grab(() => py._applyAdsHandTable(leg({ ticker: 'ABTC', ...WRONG.ABTC }), 'ABTC', 8.48));
  assert.deepStrictEqual(warns(), [], 'a fresh corrected row must not warn');
});

pruefe('price-only refusal names both hand tables (the same throw fires for share-count rows)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'pull-yahoo.js'), 'utf8');
  assert.ok(src.includes("throw new Error('price-only refused: ADS hand table or share-count hand table row not confirmed on quote data"), 'refusal wording');
});

pruefe('the two tables are disjoint (a ticker in both would leave its share row unused)', () => {
  const ads = loadAdsHandTable();
  for (const t of Object.keys(TABLE)) assert.ok(!ads[t], `${t} is in both hand tables`);
});

pruefe('loader rejects malformed rows (fail loud, never silently off)', () => {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'share-ht-')), 't.json');
  const good = { shares: 100, sharesAsOf: '2026-07-30', reviewBy: '2026-11-16', wrongShares: [200], source: { url: 'https://x.test/a', quote: 'q' }, verifiedAt: 'v' };
  fs.writeFileSync(tmp, JSON.stringify({ X: good }));
  assert.ok(loadShareCountTable(tmp).X, 'a well-formed row must load');
  const cases = [[{ shares: 100.5 }, /shares/], [{ wrongShares: [] }, /wrongShares/], [{ wrongShares: [105] }, /too close/],
    [{ sharesAsOf: '30.07.2026' }, /sharesAsOf/], [{ source: { url: 'https://x.test/a', quote: '' } }, /source/], [{ verifiedAt: '' }, /verifiedAt/],
    [{ reviewBy: undefined }, /reviewBy/], [{ reviewBy: '16.11.2026' }, /reviewBy/]];
  for (const [patch, re] of cases) {
    fs.writeFileSync(tmp, JSON.stringify({ X: Object.assign({}, good, patch) }));
    assert.throws(() => loadShareCountTable(tmp), re, JSON.stringify(patch));
  }
  for (const root of ['[]', 'true', '42', 'null']) {
    fs.writeFileSync(tmp, root);
    assert.throws(() => loadShareCountTable(tmp), /root must be an object/, 'root ' + root + ' accepted');
  }
});

pruefe('wiring: the helper pull-yahoo.js calls at both marketCap sites applies the share table after the ADS table', () => {
  const py = require('../pull-yahoo.js');
  const s = leg({ ticker: 'ABTC', ...WRONG.ABTC });
  assert.strictEqual(py._applyAdsHandTable(s, 'ABTC', 8.48).status, 'corrected');
  assert.ok(Math.abs(s.marketCap.value - 8.48 * 72822306) < 1);
  // The price-only site refuses on 'stale' from either table (pinned verbatim in ads-verhaeltnis-waechter).
  assert.strictEqual(py._applyAdsHandTable(leg({ ticker: 'ABTC', px: 8.48, vendorShares: 130000000 }), 'ABTC', 8.48).status, 'stale');
  assert.strictEqual(py._applyAdsHandTable(leg({ ticker: 'HSAI', px: 16.25, vendorShares: 1257137688 }), 'HSAI', 16.25).status, 'corrected');
});

pruefe('break-once on test data: a lib copy without the drift check turns the drift case red', () => {
  const anchor = '  if (!row.wrongShares.some((w) => near(implied, w))) {';
  const lines = fs.readFileSync(LIB_FILE, 'utf8').split(/\r?\n/);
  assert.strictEqual(lines.filter((l) => l === anchor).length, 1, 'exact whole-line mutation anchor');
  const mod = new Module(LIB_FILE, module);
  mod.filename = LIB_FILE; mod.paths = module.paths; mod.require = createRequire(LIB_FILE);
  mod._compile(lines.map((l) => (l === anchor ? '  if (false) {' : l)).join('\n'), LIB_FILE);
  const broken = mod.exports.applyShareCountTable;
  assert.throws(() => bleibtStale(leg({ ticker: 'ABTC', px: 8.48, vendorShares: 130000000 }), 'ABTC', broken), assert.AssertionError);
  breaks++;
});

for (const [f, before] of hashes) {
  pruefe('live file unchanged: ' + f, () => assert.strictEqual(sha(f), before));
}
console.log(`share-count-hand-table: ${ok} ok, ${fail} fail, ${breaks} break-once fired`);
if (fail || breaks !== 4) process.exit(1); // 07.11.2026: the suffix-flag guard adds the second break-once; 13.12.2026: JOJO.BO the third; 19.12.2026: ISAE3.SA the fourth
