'use strict';
// 24.12.2026: five known firms whose Yahoo series mixes two price bases inside the last 12 months (share split of about 1.4 not
// restated, rand and cents, two spin-offs). Their distance to the 52-week high and their 12-month change stay empty until the
// row in configs/financial-known-cases.json is removed; the jump guard of lib/price12m.js sees factor 3 and more or a round split from 2:1 and misses four of them.
// Break switches: --prove-red-rows (no rows), --prove-red-store (rows without storeFields).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FIRMS = ['301031.SZ', '688625.SS', 'OPA.JO', 'HEGAM.NS', 'HEGAM.BO', 'VEDL.NS', 'VEDL.BO'], OTHER = 'KBH';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'price-breaks-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.env.FINDASH_PRICES_DIR = dir;
process.env.FINDASH_ATH_STATE = path.join(dir, 'ath.json');
fs.writeFileSync(process.env.FINDASH_ATH_STATE, '{"entries":{}}');

const F = require('../lib/financial-known-cases.js');
if (process.argv.includes('--prove-red-rows')) F.table.reviewHolds = F.table.reviewHolds.filter((h) => !FIRMS.includes(h.ticker));
if (process.argv.includes('--prove-red-store')) for (const h of F.table.reviewHolds) delete h.storeFields;
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { buildUniverse, validateUniverse } = require('../scripts/write-filter-universe.js');
const { price12mFor } = require('../lib/price12m.js');

// A real snapshot (KB Home, price 38.70 USD, 52-week high 67.57 USD) under each listing's name.
const base = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'hand-table-zahlen-20261223.json'), 'utf8')).snapshots.KBH;
const row = (ticker) => {
  const s = structuredClone(base); s.meta.ticker = ticker;
  const feed = buildUniverse({ snapshots: [prepareSnapshot(s)], excluded: new Map([[ticker, ['dup-issuer']]]), athEntries: {}, generatedAt: '2026-12-24T10:27:00.000Z' });
  assert.deepEqual(validateUniverse(feed, 1000), []);
  return feed.rows[0];
};

test('filter: no distance to the 52-week high, one German sentence says why; another firm keeps its value', () => {
  assert.equal(row(OTHER).d52, -42.73);
  for (const t of FIRMS) {
    const r = row(t);
    assert.equal(r.d52, undefined, t);
    assert.equal(r.aus.filter((a) => a.startsWith('Der Abstand zum 52-Wochen-Hoch und die Kursänderung über 12 Monate werden nicht gezeigt, weil ')).length, 1, t);
  }
});

test('boards: the 12-month change is empty with the code jump, although the jump guard would show a number', () => {
  // A year of flat closes with the real step of 301031.SZ (factor 0.655): the guard lets it pass.
  const days = []; for (let d = Date.UTC(2025, 10, 20); d <= Date.UTC(2026, 11, 23); d += 864e5) days.push(new Date(d).toISOString().slice(0, 10));
  const series = days.map((date) => ({ date, close: date < '2026-06-01' ? 173.86 : 113.85 }));
  assert.equal(price12mFor(series, '2026-12-24').price12m.changePct, -34.5);
  const store = require('../lib/price-history-store.js');
  store.saveAll(dir, Object.fromEntries([...FIRMS, OTHER].map((t) => [t, series])));
  const { athUndKurs } = require('../scripts/write-findash-export.js');
  assert.equal(athUndKurs(OTHER).price12m?.changePct, -34.5, JSON.stringify(athUndKurs(OTHER)));
  for (const t of FIRMS) { const r = athUndKurs(t); assert.equal(r.price12m, null, t); assert.equal(r.price12mReason, 'jump', t); }
});
