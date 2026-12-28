'use strict';
// 24.12.2026: ten known firms (five first, five more the same day) whose Yahoo series mixes two price bases inside the last 12 months (share split of about 1.4 not
// restated, rand and cents, two spin-offs, one price frozen for a year). Their distance to the 52-week high and their 12-month change stay empty until the
// row in configs/financial-known-cases.json is removed; the jump guard of lib/price12m.js sees factor 3 and more or a round split from 2:1 and misses four of them.
// The all-time high of 25 listings stays empty as well: marked in external-data/ath-state.json, with a sentence in the filter.
// 25.12.2026: 6870.TWO (one share becomes four on 28.12.) and the all-time high of CORD.L and OCI.L (Yahoo closed 21.12. at the net asset value per share).
// Break switches: --prove-red-rows (no rows), --prove-red-store (rows without storeFields), --prove-red-marks (no marks).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FIRMS = ['301031.SZ', '688625.SS', 'OPA.JO', 'HEGAM.NS', 'HEGAM.BO', 'VEDL.NS', 'VEDL.BO', '301219.SZ', '002831.SZ', '688489.SS', '302132.SZ'], OTHER = 'KBH';
// 27.12.2026: Yahoo's own 52-week high lies below earlier closes and a second source; only the distance to it is held.
const WRONG_HIGH = ['0501.HK', '0668.HK', '0699.HK', 'PSTEY'];
// Only the 12-month change is wrong: the 52-week high is later than the split.
const ONLY_12M = ['301607.SZ'];
// Only the all-time high rests on a wrong close; their rows hold no metric.
const ONLY_ATH = ['CORD.L', 'OCI.L'];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'price-breaks-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.env.FINDASH_PRICES_DIR = dir;
process.env.FINDASH_ATH_STATE = path.join(dir, 'ath.json');
const HIGH = { ath: 143.545, athDate: '2026-12-21', lastClose: 120, lastDate: new Date().toISOString().slice(0, 10), needsReseed: false };
fs.writeFileSync(process.env.FINDASH_ATH_STATE, JSON.stringify({ entries: { KBH: HIGH, 'CORD.L': HIGH, 'OCI.L': HIGH } }));

const F = require('../lib/financial-known-cases.js');
if (process.argv.includes('--prove-red-rows')) F.table.reviewHolds = F.table.reviewHolds.filter((h) => ![...FIRMS, ...WRONG_HIGH, ...ONLY_12M, ...ONLY_ATH, '6870.TWO'].includes(h.ticker));
if (process.argv.includes('--prove-red-store')) for (const h of F.table.reviewHolds) delete h.storeFields;
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const { buildUniverse, validateUniverse } = require('../scripts/write-filter-universe.js');
const { price12mFor } = require('../lib/price12m.js');

// A real snapshot (KB Home, price 38.70 USD, 52-week high 67.57 USD) under each listing's name.
const base = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'hand-table-zahlen-20261223.json'), 'utf8')).snapshots.KBH;
const row = (ticker, athEntries = {}) => {
  const s = structuredClone(base); s.meta.ticker = ticker;
  s.marketCap.regularMarketTime = new Date().toISOString(); // a quote of today, else the stale-price hold empties the row too
  const feed = buildUniverse({ snapshots: [prepareSnapshot(s)], excluded: new Map([[ticker, ['dup-issuer']]]), athEntries, generatedAt: '2026-12-24T10:27:00.000Z' });
  assert.deepEqual(validateUniverse(feed, 1000), []);
  return feed.rows[0];
};

test('filter: no distance to the 52-week high, one German sentence says why; another firm keeps its value', () => {
  assert.equal(row(OTHER).d52, -42.73);
  for (const t of ONLY_12M) assert.equal(row(t).d52, -42.73, t);
  for (const t of FIRMS) {
    const r = row(t);
    assert.equal(r.d52, undefined, t);
    assert.equal(r.aus.filter((a) => /^(Der |P\/E, |Dividendenrendite, Ausschüttungsquote, )Abstand zum 52-Wochen-Hoch und (die )?Kursänderung über 12 Monate werden nicht gezeigt, weil /.test(a)).length, 1, t);
  }
});

test('filter: a 52-week high of Yahoo below earlier closes shows no distance, with its sentence (27.12.2026)', () => {
  for (const t of WRONG_HIGH) {
    const r = row(t);
    assert.equal(r.d52, undefined, t);
    assert.equal(r.aus.filter((a) => /^Der Abstand zum 52-Wochen-Hoch wird nicht gezeigt, weil Yahoo bei .* unter früheren Schlusskursen liegt\. Eine zweite Quelle nennt /.test(a)).length, 1, t);
    assert.equal(r.pe, row(OTHER).pe, t + ': nothing else is held');
  }
});

test('filter: dividend per old share and wrong earnings per share stay empty with their sentence (25.12.2026)', () => {
  const free = row(OTHER);
  assert.ok(free.dy > 0 && free.po > 0 && free.pe > 0);
  for (const t of ['301219.SZ', '301607.SZ']) {
    const r = row(t);
    assert.deepEqual([r.dy, r.dySt, r.po, r.pe], [undefined, 'unbekannt', undefined, free.pe], t);
    // The list starts with the bare field names: findash reads the withheld fields from the text before "werden nicht gezeigt".
    assert.equal(r.aus.filter((a) => /^Dividendenrendite, Ausschüttungsquote(,| und) .*werden nicht gezeigt, weil /.test(a)).length, 1, t);
  }
  const chengdu = row('302132.SZ');
  assert.deepEqual([chengdu.pe, chengdu.peSt, chengdu.po], [undefined, 'unbekannt', free.po]);
  assert.equal(chengdu.aus.filter((a) => a.startsWith('P/E, Abstand ') && a.includes('Beim Gewinn je Aktie rechnet Yahoo mit 0,21 Yuan')).length, 1);
});

test('boards: the 12-month change is empty with the code jump, although the jump guard would show a number', () => {
  // A year of flat closes with the real step of 301031.SZ (factor 0.655): the guard lets it pass.
  const days = []; for (let d = Date.UTC(2025, 10, 20); d <= Date.UTC(2026, 11, 23); d += 864e5) days.push(new Date(d).toISOString().slice(0, 10));
  const series = days.map((date) => ({ date, close: date < '2026-06-01' ? 173.86 : 113.85 }));
  assert.equal(price12mFor(series, '2026-12-24').price12m.changePct, -34.5);
  const store = require('../lib/price-history-store.js');
  store.saveAll(dir, Object.fromEntries([...FIRMS, ...ONLY_12M, OTHER].map((t) => [t, series])));
  const { athUndKurs } = require('../scripts/write-findash-export.js');
  assert.equal(athUndKurs(OTHER).price12m?.changePct, -34.5, JSON.stringify(athUndKurs(OTHER)));
  for (const t of [...FIRMS, ...ONLY_12M]) { const r = athUndKurs(t); assert.equal(r.price12m, null, t); assert.equal(r.price12mReason, 'jump', t); }
});

test('filter: a marked all-time high is empty with one German sentence, an unmarked one is shown without it', () => {
  // The 25 marks of 24.12.2026. 603005.SS is right among them: Yahoo counts 1.2, 1.1 and 1.3 where the firm gave 1.4, 1.2 and 1.6.
  // A listing leaves this list only together with a checked history.
  const MARKED = ('KLAC CRWD MLI 6861.T 8174.T 1440.HK 8035.T APH 2382.SR BCG.L 301031.SZ 688625.SS 300624.SZ 688261.SS 603005.SS 300024.SZ '
    + '002354.SZ OPA.JO 000564.SZ 000166.SZ 2250.SR HEGAM.NS VEDL.NS VIV.PA TMPV.NS').split(' ');
  const { entries } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'external-data', 'ath-state.json'), 'utf8'));
  if (process.argv.includes('--prove-red-marks')) for (const t of MARKED) entries[t].needsReseed = false;
  const sentence = (r) => r.aus.filter((a) => a.startsWith('Abstand zum Allzeithoch wird nicht gezeigt, weil ')).length;
  for (const t of MARKED) { const r = row(t, entries); assert.equal(r.ath, undefined, t); assert.equal(sentence(r), 1, t); }
  const free = row(OTHER, { [OTHER]: { ath: 100, athDate: '2026-01-05', lastClose: 80, lastDate: new Date().toISOString().slice(0, 10), needsReseed: false } });
  assert.equal(free.ath, -20); assert.equal(sentence(free), 0);
  // Bosch is held by its row in the known-cases table and brings that sentence; the general one would be a second.
  assert.equal(sentence(row('BOSCHLTD.NS', { 'BOSCHLTD.NS': { needsReseed: true } })), 0);
});

test('6870.TWO: every ratio of a price and a figure per share is empty with one sentence, the rest stays (25.12.2026)', () => {
  const free = row(OTHER), r = row('6870.TWO');
  for (const k of ['ps', 'pe', 'fpe', 'dy', 'd52']) { assert.ok(Number.isFinite(free[k]), k); assert.equal(r[k], undefined, k); }
  assert.deepEqual([r.peSt, r.dySt, r.evs, r.po, r.mc, r.g], ['unbekannt', 'unbekannt', free.evs, free.po, free.mc, free.g]);
  assert.equal(r.aus.filter((a) => a.startsWith('P/S, P/E, Forward P/E, Dividendenrendite und Abstand zum 52-Wochen-Hoch werden nicht gezeigt, weil ')).length, 1);
});

test('CORD.L and OCI.L: the all-time high is empty in filter and boards, the filter names the wrong close; the other fields stay (25.12.2026)', () => {
  const free = row(OTHER, { [OTHER]: HIGH }); assert.equal(free.ath, -16.4);
  const { athUndKurs } = require('../scripts/write-findash-export.js');
  assert.equal(athUndKurs(OTHER).ath.distancePct, -16.4);
  for (const [t, wrong, right] of [['CORD.L', '143,54', '118'], ['OCI.L', '791', '500']]) {
    const r = row(t, { [t]: HIGH }), said = r.aus.filter((a) => a.startsWith('Abstand zum Allzeithoch wird nicht gezeigt, weil '));
    assert.deepEqual([r.ath, r.d52, r.ps, r.pe, r.dy], [undefined, free.d52, free.ps, free.pe, free.dy], t);
    assert.equal(said.length, 1, t); assert.ok(said[0].includes(`Schlusskurs von ${wrong} Pence`) && said[0].endsWith(`Richtig sind ${right} Pence.`), said[0]);
    assert.deepEqual([athUndKurs(t).ath, athUndKurs(t).athReason], [null, 'reseed-needed'], t);
    assert.equal(row(t).aus.filter((a) => a === said[0]).length, 1, 'also without a stored high');
  }
});

test('price step: the first real price after a year of one frozen price gives no step; a hold without any field is refused', () => {
  const { stepFor } = require('../scripts/write-preisschritt-export.js');
  const entry = { total: 2, tail: [{ date: '2026-12-23', close: 72.18 }, { date: '2026-12-24', close: 52.8 }] };
  assert.deepEqual(stepFor('302132.SZ', entry), { skip: 'invalid-close' });
  assert.equal(stepFor(OTHER, entry).row.c1, 52.8);
  const bad = structuredClone(F.table), hold = bad.reviewHolds.find((h) => h.ticker === '301607.SZ');
  F.validateTable(bad); hold.metrics = []; F.validateTable(bad); delete hold.storeFields;
  assert.throws(() => F.validateTable(bad), /Invalid review hold: 301607\.SZ/);
});
