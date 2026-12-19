'use strict';
// Guard for the renewal of the ISA Energia row ISAE3.SA on 2026-12-19 (utilities board rank 7 that day).
// The share counts are unchanged (issuer page "Atualizado em 30 de novembro de 2026", read again 2026-12-19: 238,170,004 ON and
// 465,157,744 PN). Only the price ratio moved: the row of 2026-12-04 used the closes of 03.12.2026 (PN/ON 0.774), on 18.12.2026 it
// was 0.715, so the old row showed the market cap 4.8 % too high (3,819 M instead of about 3,644 M USD), beyond the 3 % tolerance.
// The row now follows the closes of 18.12.2026; the lasting fix is the class sum (configs/mcap-class-sum.json), which needs ISAE4.SA.
// Values run through the REAL lib/market-cap-guard.js on the vendor state of the stored snapshot of run 50462063286 (data day
// 2026-12-19, tests/fixtures/hand-table-isae3-20261219.json). No wall clock; live files are hashed before and after.
// Break-once on test data only: `node tests/hand-table-fristen-20261219.test.js --prove-red` puts the count of 04.12.2026 back and must exit 1.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const guard = require('../lib/market-cap-guard.js');
const { applyShareCountTable } = require('../lib/ads-hand-table.js');
const fixture = require('./fixtures/hand-table-isae3-20261219.json').snapshot;

const root = path.resolve(__dirname, '..');
const live = ['configs/share-count-hand-table.json', 'lib/market-cap-guard.js', 'lib/ads-hand-table.js', 'tests/fixtures/hand-table-isae3-20261219.json'];
const liveHashes = () => live.map(f => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex'));
const beforeHashes = liveHashes();

const T = 'ISAE3.SA';
const SHARES = Math.round(238170004 + 465157744 * (25.920000076293945 / 36.25)); // closes of 18.12.2026, Yahoo chart
const OLD_SHARES = 598235567, OLD_REVIEW = '2027-01-04', REVIEW = '2027-01-19';
const DAY = '2026-12-19';
/** The stored vendor state, optionally moved to another data day or another implied count. */
function packet(day = DAY, implied) {
  const s = structuredClone(fixture);
  delete s.storedCorrected;
  // A later data day brings its own quote time (the stale-price gate compares it with the run day).
  if (day !== DAY) { s.marketCap.asOf = day + 'T09:00:00.000Z'; s.meta.asOf = s.marketCap.asOf; s.marketCap.regularMarketTime = day + 'T00:00:00.000Z'; }
  if (implied) s.marketCap.value = s.price.regularMarketPrice * implied;
  return s;
}
/** Runs fn on data day `day`: the guard's run day is RUN_DATE_UTC, never the wall clock (P250 clock shift). */
function quiet(fn, day = DAY) {
  const warn = console.warn, run = process.env.RUN_DATE_UTC; console.warn = () => {}; process.env.RUN_DATE_UTC = day;
  try { return fn(); } finally { console.warn = warn; if (run === undefined) delete process.env.RUN_DATE_UTC; else process.env.RUN_DATE_UTC = run; }
}
function corrected(day = DAY) {
  const s = packet(day);
  const out = quiet(() => guard.prepareMarketCap(s), day);
  assert.equal(out.marketCap.source, 'hand-table:shares', `${T}: the correction does not apply on ${day}`);
  assert.ok(Math.abs(out.marketCap.value / (s.price.regularMarketPrice * SHARES) - 1) < 1e-9, `${T}: not price x ${SHARES} on ${day}`);
  return out;
}

if (process.argv.includes('--prove-red')) {
  guard.table[T].shares = OLD_SHARES; // the count of 04.12.2026 back
  corrected();
  console.log('hand-table-fristen-20261219: --prove-red did NOT fire');
  process.exit(0);
}

test('the ISAE3.SA row is renewed with the closes of 2026-12-18 and the evidence of the check of 2026-12-19', () => {
  const row = guard.table[T], r = row.renewal;
  assert.equal(SHARES, 570773832);
  assert.equal(row.shares, SHARES);
  assert.equal(row.sharesAsOf, '2026-12-18');
  assert.equal(row.reviewBy, REVIEW);
  assert.equal(row.verifiedAt, '2026-12-19');
  assert.equal(row.withholdUnverified, true);
  assert.deepEqual([...row.wrongShares].sort(), [660801338, 703327748]);
  assert.ok(r && r.checkedAt === '2026-12-19' && r.previousReviewBy === OLD_REVIEW && r.previousShares === OLD_SHARES, 'renewal record');
  assert.equal(r.newestCount, SHARES);
  assert.ok(r.source.url.startsWith('https://') && r.source.quote.includes('238.170.004') && r.source.quote.includes('465.157.744'));
  assert.ok(r.vendorSeen.includes('50462063286') && r.reviewByReason);
  assert.match(row.reason, /570,8 Mio\. Stammaktien-Gegenwerten/);
  assert.match(row.reason, /Schlusskursen 25,92 und 36,25 BRL vom 18\.12\.2026/);
  assert.doesNotMatch(row.reason, /[–—]| - |kauf|verkauf/i, 'dash as punctuation or a trading word');
});

test('on the vendor state of 2026-12-19 the market cap is about 3,644 M USD; the old row gave 3,819 M, 4.8 % too high', () => {
  const s = packet();
  assert.equal(Math.round(s.marketCap.value / s.price.regularMarketPrice), 703327719, 'the vendor still prices ON plus PN at the ON price');
  const out = corrected();
  assert.ok(Math.abs(out.marketCap.value - 3643857700) < 1, String(out.marketCap.value));
  assert.equal(out.meta.marketCapReason, guard.table[T].reason);
  const oldOut = packet();
  applyShareCountTable(oldOut, T, oldOut.price.regularMarketPrice, { [T]: { ...guard.table[T], shares: OLD_SHARES } });
  assert.ok(Math.abs(oldOut.marketCap.value - fixture.storedCorrected.value) < 1, 'the old row reproduces the shown value of 2026-12-19');
  assert.ok(Math.abs(oldOut.marketCap.value / out.marketCap.value - 1 - 0.0481) < 0.001);
});

test('the old count is now outside the tolerance: a vendor value at that count is withheld, never confirmed', () => {
  const out = quiet(() => guard.prepareMarketCap(packet(DAY, OLD_SHARES)));
  assert.equal(out.marketCap.value, null);
  assert.equal(out.marketCap.source, 'hand-table:market-cap-hold');
});

test('the row applies up to its new date and withholds from the day after', () => {
  corrected(OLD_REVIEW);
  corrected('2027-01-05');
  corrected(REVIEW);
  const out = quiet(() => guard.prepareMarketCap(packet('2027-01-20', 703327748)), '2027-01-20');
  assert.equal(out.marketCap.value, null);
  assert.match(out.meta.marketCapReason, /^Börsenwert nicht verlässlich:/);
});

test('break-once: with the count of 2026-12-04 back the check is red', () => {
  const child = spawnSync(process.execPath, [__filename, '--prove-red'], { cwd: root, encoding: 'utf8' });
  assert.equal(child.status, 1, child.stdout);
  assert.match(child.stderr, /ISAE3\.SA: not price x 570773832 on 2026-12-19/);
});

test('live files stayed unchanged', () => assert.deepEqual(liveHashes(), beforeHashes));
