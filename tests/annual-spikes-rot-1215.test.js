'use strict';
// Red run of 15.12.2026 (CI run 49653851368): five sourced baseline entries; break-once mutations stay in memory.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const W = require('../scripts/watch-annual-spikes.js');
const B = require('../data-health/annual-spikes-baseline.json');

// Native triples (index 0 = newer neighbour) as the watcher derives them from the 15.12. artifact, rounded to
// ten significant digits like nativerSchluessel(); fx is the stored fxRateApplied of that day; key is the USD key the
// watcher printed for the artifact finding (stabilerSchluessel).
const CASES = [
  { ticker: '002642.SZ', reihe: 'annualNetIncome', index: 2, end: '2023-12-31', ccy: 'CNY', fx: 0.15006903,
    werte: [28106860.36, -357281482.3, 12199930.51], quelle: '1222985035',
    key: '002642.SZ|annualNetIncome|werte:4217969.270570651|-53616885.47821972|1830831.7377031052' },
  { ticker: 'ADNT', reihe: 'annualNetIncome', index: 1, end: '2025-09-30', ccy: 'USD', fx: 1,
    werte: [-17000000, -281000000, 18000000], quelle: '000167054126000122',
    key: 'ADNT|annualNetIncome|werte:-17000000|-281000000|18000000' },
  { ticker: 'MLAB', reihe: 'annualOpInc', index: 2, end: '2024-03-31', ccy: 'USD', fx: 1,
    werte: [16336000, -272075000, 3320000], quelle: '000143774925018586',
    key: 'MLAB|annualOpInc|werte:16336000|-272075000|3320000' },
  { ticker: 'MLAB', reihe: 'annualNetIncome', index: 2, end: '2024-03-31', ccy: 'USD', fx: 1,
    werte: [-1974000, -254246000, 930000], quelle: '000143774925018586',
    key: 'MLAB|annualNetIncome|werte:-1974000|-254246000|930000' },
  { ticker: 'UL.VI', reihe: 'annualNetIncome', index: 2, end: '2023-12-31', ccy: 'EUR', fx: 1.077006,
    werte: [146200000, -1629100000, 178200000], quelle: '2024_Full-Year_Results',
    key: 'UL.VI|annualNetIncome|werte:157458277.2|-1754550474.6|191922469.2' },
];

// One synthetic snapshot per case: a filler year before the triple so the outlier sits at c.index, as in the artifact.
function finding(c, { werte = c.werte, ccy = c.ccy, fx = c.fx, ticker = c.ticker, end = c.end } = {}) {
  const pad = c.index - 1, ends = [];
  for (let i = 0; i < pad + 3; i++) ends.push(i === pad + 1 ? end : `${2090 - i}-12-31`);
  const nativ = [...Array(pad).fill(werte[0]), ...werte];
  const s = { meta: { ticker, reportingCurrency: 'USD', reportingCurrencyOriginal: ccy, fxConverted: true, fxRateApplied: fx,
    statementPeriods: { [c.reihe]: ends.map(e => ({ end: e, duration: '12M', currency: ccy, unit: 'currency' })) } },
  annual: { [c.reihe]: nativ.map(v => ({ value: v * fx })), [c.reihe + 'Ends']: ends } };
  const hit = W.findeAusreisser(s.annual[c.reihe]).find(h => h.index === c.index);
  assert.ok(hit, `${ticker} synthetic outlier at index ${c.index}`);
  return { ticker, reihe: c.reihe, periode: null, ...hit, nativ: W.nativeIdentitaet(s, c.reihe, hit.index) };
}
function known(f, b = B) {
  const keys = new Set(b.faelle), native = b.nativeIdentitaeten;
  return W.istBekannt(f, keys, W.fundeJeReihe([f], keys, native), native, [f]);
}
const entryOf = c => B.nativeIdentitaeten.filter(e => e.ticker === c.ticker && e.reihe === c.reihe && e.datenstand === '2026-12-15');

test('Rot 15.12.: each entry carries the derived native triple, its source and the run, and is known', () => {
  for (const c of CASES) {
    const entries = entryOf(c);
    assert.equal(entries.length, 1, `${c.ticker} ${c.reihe}`);
    assert.deepEqual(entries[0].nativ, { periode: c.end, waehrung: c.ccy, werte: c.werte });
    assert.equal(entries[0].fxRateApplied, c.fx);
    assert.equal(entries[0].schluessel, c.key, `${c.ticker} stored key is the artifact key`);
    assert.ok(B.faelle.includes(c.key), `${c.ticker} key in faelle`);
    if (c.ccy === 'USD') assert.equal(W.stabilerSchluessel(finding(c)), c.key, `${c.ticker} key matches the USD triple`);
    assert.ok(B.hinweis.includes(c.quelle), `${c.ticker} source in hinweis`);
    assert.equal(known(finding(c)), true, `${c.ticker} ${c.reihe}`);
  }
  assert.ok(B.hinweis.includes('49653851368'));
  assert.equal(B.anzahl, B.faelle.length);
  assert.equal(new Set(B.faelle).size, B.faelle.length);
  assert.equal(W.basisGueltig(B, 16096).ok, true);
});

test('Rot 15.12.: the non-USD entries stay known under 3 % FX drift (native identity, not the USD float)', () => {
  for (const c of CASES.filter(x => x.ccy !== 'USD')) assert.equal(known(finding(c, { fx: c.fx * 1.03 })), true, c.ticker);
});

test('Rot 15.12.: changed center, either neighbour, currency, year or issuer stays NEW', () => {
  for (const c of CASES) {
    for (const i of [0, 1, 2]) {
      const werte = [...c.werte]; werte[i] += 1000;
      assert.equal(known(finding(c, { werte })), false, `${c.ticker} ${c.reihe} value ${i}`);
    }
    assert.equal(known(finding(c, { ccy: c.ccy === 'GBP' ? 'CHF' : 'GBP' })), false, `${c.ticker} currency`);
    assert.equal(known(finding(c, { end: '2019-12-31' })), false, `${c.ticker} year`);
    assert.equal(known(finding(c, { ticker: 'ROT1215-UNRELATED' })), false, `${c.ticker} issuer`);
  }
});

test('Rot 15.12.: 300278.SZ (stale Yahoo packet) and PCT.L revenue are not absorbed', () => {
  assert.equal(B.faelle.some(k => /^(300278\.SZ|PCT\.L\|annualRev)\|/.test(k)), false);
  assert.equal(B.nativeIdentitaeten.some(e => e.ticker === '300278.SZ' || (e.ticker === 'PCT.L' && e.reihe === 'annualRev')), false);
  const stale = { ticker: '300278.SZ', reihe: 'annualNetIncome', index: 1, end: '2020-12-31', ccy: 'CNY', fx: 0.14945672,
    werte: [38920100, -585230300, 60996610] };
  assert.equal(known(finding(stale)), false, '300278.SZ stays NEW');
  const pct = { ticker: 'PCT.L', reihe: 'annualRev', index: 2, end: '2024-04-30', ccy: 'GBP', fx: 1.2847196,
    werte: [122389000, 1118772000, -101774000] };
  assert.equal(known(finding(pct)), false, 'PCT.L revenue stays NEW');
  assert.equal((B.ausgeschlossen || []).some(a => /^(300278\.SZ|PCT\.L)\|/.test(a.sperrschluessel)), false,
    'no lock takes either case out of the budget');
});

test('Rot 15.12.: removing one authority turns the guard red in memory, live files stay byte-identical', () => {
  const files = ['scripts/watch-annual-spikes.js', 'data-health/annual-spikes-baseline.json'];
  const hashes = () => files.map(f => crypto.createHash('sha256').update(fs.readFileSync(path.resolve(__dirname, '..', f))).digest('hex'));
  const before = hashes();
  try {
    for (const c of CASES) {
      const [e] = entryOf(c);
      const without = { ...B, faelle: B.faelle.filter(k => k !== e.schluessel),
        nativeIdentitaeten: B.nativeIdentitaeten.filter(x => x !== e) };
      assert.equal(known(finding(c), without), false, `${c.ticker} ${c.reihe}`);
    }
    console.log('BREAK-ONCE RED Rot 15.12.: each missing authority caught');
  } finally { assert.deepEqual(hashes(), before, 'live files stay byte-identical'); }
});
