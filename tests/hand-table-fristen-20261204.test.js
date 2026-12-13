'use strict';
// Guard for the renewal of the hand-table rows that ran out on 2026-11-30 and 2026-12-04 (source check of 2026-12-04).
// - ISA Energia ISAE3.SA (utilities board rank 2 on 04.12.2026): share counts unchanged (issuer page of 30.11.2026), the row follows
//   the price ratio of the closes of 03.12.2026. Yahoo now prices the full ON plus PN total at the ON price (second wrong count).
// - Toppan 7911.T: the October and November buybacks are deducted; Yahoo is right again, the row guards against a relapse.
// - 3018.TW: register count unchanged; Yahoo right, the row guards against the count 1000 times too large.
// - JOJO.BO expires on purpose: the 1:5 split has record date 11.12.2026, after which the row's wrong count (689,614,000) is the right
//   one; a renewed row would then divide the market cap by five. Until the split the vendor value stays empty, as since 01.12.2026.
// - The six supplemented annual years: every source re-read, the vendor still ends on 2024-12-31; reviewBy one month on.
// Values run through the REAL lib/market-cap-guard.js on the stored snapshots of the earlier fixtures. No wall clock.
// Break-once on test data only: `node tests/hand-table-fristen-20261204.test.js --prove-red` puts the old date back on ISAE3.SA and must exit 1.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const guard = require('../lib/market-cap-guard.js');
const annual = require('../configs/sourced-annual-years.json');
const zj = require('./fixtures/hand-table-zahlenjagd-20261030.json').snapshots;
const p205 = require('./fixtures/market-cap-p205.json');

const root = path.resolve(__dirname, '..');
const live = ['configs/share-count-hand-table.json', 'configs/sourced-annual-years.json', 'lib/market-cap-guard.js',
  'tests/fixtures/hand-table-zahlenjagd-20261030.json', 'tests/fixtures/market-cap-p205.json'];
const liveHashes = () => live.map(f => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex'));
const beforeHashes = liveHashes();

const FIRST_NEW_DAY = '2026-12-05';
const ROWS = {
  'ISAE3.SA': { shares: Math.round(238170004 + 465157744 * (26.690000534057617 / 34.47999954223633)), reviewBy: '2027-01-04', old: '2026-12-04' },
  '7911.T': { shares: 589412480 - 2 * (13947987 + 204248) - 2932600 - 3895100, reviewBy: '2027-02-15', old: '2026-11-30' },
  '3018.TW': { shares: 75377715, reviewBy: '2027-03-31', old: '2026-11-30' },
};
const BASE = { 'ISAE3.SA': () => zj['ISAE3.SA'], '7911.T': () => zj['7911.T'], '3018.TW': () => p205['3018.TW'] };
/** Snapshot whose vendor market cap implies `count` shares on data day `day`. */
function packet(t, count, day) {
  const s = structuredClone(BASE[t]());
  s.meta.ticker = t;
  s.marketCap = { ...s.marketCap, value: s.price.regularMarketPrice * count, source: 'yahoo_quote', asOf: day + 'T09:00:00.000Z' };
  s.meta.asOf = s.marketCap.asOf;
  delete s.marketCap.yahooValue;
  return s;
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
}

if (process.argv.includes('--prove-red')) {
  guard.table['ISAE3.SA'].reviewBy = '2026-12-04'; // the old date back on one row
  expectCorrects('ISAE3.SA', 703327748, FIRST_NEW_DAY);
  console.log('hand-table-fristen-20261204: --prove-red did NOT fire');
  process.exit(0);
}

test('the three share-count rows are renewed with the check of 2026-12-04 and its evidence', () => {
  for (const [t, want] of Object.entries(ROWS)) {
    const row = guard.table[t], r = row.renewal;
    assert.equal(row.withholdUnverified, true, t);
    assert.equal(row.shares, want.shares, t + ': count');
    assert.equal(row.reviewBy, want.reviewBy, t);
    assert.equal(row.verifiedAt, '2026-12-04', t);
    assert.ok(r && r.checkedAt === '2026-12-04' && r.previousReviewBy === want.old, t + ': renewal record');
    assert.ok(r.source.url.startsWith('https://') && r.source.quote && r.vendorSeen && r.reviewByReason, t);
    assert.doesNotMatch(row.reason, /[–—]| - |kauf|verkauf/i, t);
  }
  assert.equal(ROWS['ISAE3.SA'].shares, 598235567);
  assert.match(guard.table['ISAE3.SA'].reason, /Schlusskursen 26,69 und 34,48 BRL vom 03\.12\.2026/);
});

test('from the first new data day each row still corrects every known wrong vendor count', () => {
  for (const t of Object.keys(ROWS)) for (const wrong of guard.table[t].wrongShares) expectCorrects(t, wrong, FIRST_NEW_DAY);
});

test('the vendor counts seen on 2026-12-04 are confirmed, not multiplied', () => {
  for (const [t, seen] of [['7911.T', 555189435], ['3018.TW', 75377712]]) {
    const s = packet(t, seen, FIRST_NEW_DAY);
    const out = quiet(() => guard.prepareMarketCap(s));
    assert.notEqual(out.marketCap.source, 'hand-table:shares', t);
    assert.equal(out.marketCap.value, s.marketCap.value, t);
  }
});

test('JOJO.BO is not renewed past its split: from 11.12.2026 its wrong count is the right one', () => {
  // 13.12.2026: the split took effect (vendor close 143.95 INR on 10.12., 28.79 INR adjusted), so the row left the table;
  // tests/share-count-hand-table.test.js keeps it out. A row back in the table must still end before the split.
  const row = guard.table['JOJO.BO'];
  if (!row) return;
  assert.ok(row.reviewBy < '2026-12-11', 'a JOJO row valid on the split day would divide the market cap by five');
  assert.deepEqual(row.wrongShares, [row.shares * 5]);
});

test('the six annual years are renewed to 2027-01-04 with the check of 2026-12-04', () => {
  assert.equal(annual.records.length, 6);
  for (const r of annual.records) {
    assert.equal(r.reviewBy, '2027-01-04', r.ticker);
    assert.equal(r.verifiedAt, '2026-12-04', r.ticker);
    assert.ok(r.renewal?.checkedAt === '2026-12-04' && r.renewal.previousReviewBy === '2026-12-04' && r.renewal.vendorSeen, r.ticker);
  }
});

test('break-once: with the old date back on ISAE3.SA the first new data day is red', () => {
  const child = spawnSync(process.execPath, [__filename, '--prove-red'], { cwd: root, encoding: 'utf8' });
  assert.equal(child.status, 1, child.stdout);
  assert.match(child.stderr, /ISAE3\.SA: the correction does not apply on 2026-12-05/);
});

test('live files stayed unchanged', () => assert.deepEqual(liveHashes(), beforeHashes));
