'use strict';
// Guard: Bosch Limited (BOSCHLTD.NS, .BO), one share became 20 on 23.12.2026. The vendor kept the quarterly earnings per share per
// old share (197.26 INR beside a price of 3,170 INR), shown as q4 of filter/bewertung.json. q4 stays empty until every quarter
// from before the ex-date is proven to be per new share; a row never mixes both bases, and ep, cp, bp stay.
// Real packets: tests/fixtures/hand-table-zahlen-20261223.json; the vendor's earningsHistory of both listings is copied below.
// Break-once: --prove-red drops the table row, --prove-red-mix accepts a row as soon as one quarter is restated; both exit 1.
process.env.RUN_DATE_UTC = '2026-12-23';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const LIVE = ['configs/financial-known-cases.json', 'lib/financial-known-cases.js', 'scripts/write-bewertung-export.js'];
const sha = () => LIVE.map(f => crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', f))).digest('hex')).join();
const before = sha();
const F = require('../lib/financial-known-cases.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { rowFor, buildFeed, validate } = require('../scripts/write-bewertung-export.js');
const fx = require('./fixtures/hand-table-zahlen-20261223.json');
const live = JSON.parse(fs.readFileSync(path.join(__dirname, '..', LIVE[0]), 'utf8'));
const HOLD = live.epsBaseHolds.find(h => h.caseId === 'boschltdns-q4eps-20261223');
if (process.argv.includes('--prove-red')) F.table.epsBaseHolds = [];
if (process.argv.includes('--prove-red-mix')) Array.prototype.every = Array.prototype.some;

const BOSCH = ['BOSCHLTD.NS', 'BOSCHLTD.BO'];
// external.earningsHistory of both listings in the snapshots of run 51289911460 (2026-12-23), oldest first.
const OLD = [['2025-12-31', 180.43], ['2026-03-31', 192.76], ['2026-09-30', 197.2599]];
const NEW = OLD.map(([q, eps]) => [q, eps / 20]);
const rowOf = (t, quarters) => {
  const s = structuredClone(fx.snapshots[t]);
  s.external = { earningsHistory: quarters.map(([q, eps]) => ({ quarter: q + 'T00:00:00.000Z', epsActual: eps })) };
  const feed = buildFeed({ snapshots: [prepareSnapshot(s)], generatedAt: '2026-12-23T10:13:59.813Z' });
  assert.deepEqual(validate(feed, Buffer.byteLength(JSON.stringify(feed))), [], 'the export\'s own validator accepts the row');
  return feed.rows[0];
};
let passed = 0, failed = 0;
const warn = console.warn, warned = [];
const check = (name, fn) => {
  console.warn = (...a) => warned.push(a.join(' '));
  try { fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message.split('\n')[0]); }
  finally { console.warn = warn; }
};

check('today\'s vendor figures per old share: no q4, the right yields stay, the log names the reason', () => {
  for (const [t, ep, cp, bp] of [['BOSCHLTD.NS', 1.53, 1.2, 8.17], ['BOSCHLTD.BO', 1.54, 1.21, 8.23]]) {
    warned.length = 0;
    const r = rowOf(t, OLD);
    assert.ok(!Object.hasOwn(r, 'q4'), t); assert.ok(!Object.hasOwn(r, 'ohne'), t);
    assert.deepEqual([r.ep, r.cp, r.bp], [ep, cp, bp], t);
    assert.equal(warned.filter(w => w.includes(t) && w.includes(HOLD.reason)).length, 1, t);
  }
});

check('restated by the vendor: q4 returns by itself, per new share', () => {
  for (const t of BOSCH) assert.deepEqual(rowOf(t, NEW).q4, [{ q: '2026-09-30', eps: 9.86 }, { q: '2026-03-31', eps: 9.64 }, { q: '2025-12-31', eps: 9.02 }], t);
});

check('never both bases in one row: one old quarter withholds all, and so does a figure adjusted for the 1:5 split only', () => {
  for (const t of BOSCH) {
    for (let i = 0; i < OLD.length; i++) {
      assert.equal(rowOf(t, NEW.map((r, k) => (k === i ? OLD[i] : r))).q4, undefined, `${t} old ${i}`);
      assert.equal(rowOf(t, NEW.map((r, k) => (k === i ? [r[0], r[1] * 4] : r))).q4, undefined, `${t} half ${i}`);
    }
    // The quarter after the split is filed per new share; it is not shown beside old ones.
    assert.equal(rowOf(t, [...OLD.slice(1), ['2026-12-31', 11]]).q4, undefined, t);
    assert.equal(rowOf(t, [...NEW, ['2026-12-31', 11]]).q4.length, 4, t);
  }
});

check('a quarter from before the split without a filed figure is not proven and withholds; only later quarters are free', () => {
  assert.equal(rowOf('BOSCHLTD.NS', [['2025-06-30', 18.9], ...NEW]).q4, undefined);
  assert.equal(rowOf('BOSCHLTD.NS', [['2026-12-31', 11], ['2027-03-31', 10]]).q4.length, 2);
});

check('no other listing is touched, whatever its figures', () => {
  assert.equal(F.epsBaseHold('BOSCHLTD.XX', OLD.map(([q, eps]) => ({ q, eps }))), null);
  assert.deepEqual(live.epsBaseHolds.flatMap(h => [h.ticker, ...h.listingAliases]).sort(), [...BOSCH].sort());
  // A frozen listing with the same quarters keeps them (row of the same export function).
  const s = structuredClone(fx.snapshots['BOSCHLTD.NS']); s.meta.ticker = 'OTHER.NS';
  s.external = { earningsHistory: OLD.map(([q, eps]) => ({ quarter: q, epsActual: eps })) };
  assert.equal(rowFor(s).q4.length, 3);
});

check('table row: filed figures reproduce the split factor and the derived quarter; broken rows are refused', () => {
  const f = HOLD.filedEps;
  assert.equal(HOLD.factor, 589922000 / 29496100);
  assert.equal(Math.round((939.28 - 566.08 - f['2026-03-31']) * 100) / 100, f['2025-12-31'], 'year less half year less March quarter');
  assert.ok(Math.abs((228.72 - 1240 * 0.75 / 29.4961) / 197.2599 - 1) < 0.01, 'the vendor figure is the filed one without the exceptional item, per old share');
  assert.match(HOLD.reason, /^Gewinn je Aktie der letzten Quartale wird nicht gezeigt, weil /);
  for (const bad of [{ factor: 1 }, { exDate: '2026-02-30' }, { filedEps: {} }, { filedEps: { '2026-12-31': 5 } }, { sources: [] }, { reason: '' }]) {
    assert.throws(() => F.validateTable({ ...live, epsBaseHolds: [{ ...HOLD, ...bad }] }), /eps base hold/, JSON.stringify(bad));
  }
  assert.throws(() => F.validateTable({ ...live, epsBaseHolds: [HOLD, { ...HOLD, caseId: 'x', ticker: 'BOSCHLTD.BO', listingAliases: [] }] }), /eps base hold/, 'one row per listing');
  assert.doesNotThrow(() => F.validateTable({ ...live, epsBaseHolds: undefined }));
});

check('live files unchanged by this test', () => assert.equal(sha(), before));
console.log(`hand-table-eps-basis-20261223: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
