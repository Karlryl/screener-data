'use strict';
// Drift report of the market-cap hand tables (ANDG, 05.12.2026) on fixture data only; no live file is read or written.
// Run: node tests/handtabelle-drift.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { drift } = require('../lib/handtabellen-fristen.js');

const ANDG = { shares: 114075704, wrongShares: [18540410], sharesAsOf: '2026-11-05', reviewBy: '2027-03-31' };
const snap = (ticker, value, price, extra = {}) => ({ meta: { ticker, name: ticker + ' Inc.', ...extra.meta },
  marketCap: { value, source: 'yahoo_quoteSummary', asOf: '2026-12-05T15:56:56.457Z', ...extra.marketCap }, price: { regularMarketPrice: price, currencyUnit: 'USD' } });
const lese = map => t => map[t] || null;
const universum = [{ t: 'ANDG', n: 'Andersen Group Inc.', b: 'consumer-discretionary', rk: 47, mc: 1058101696 }];

test('a share-count row whose vendor count left the 3 % band is named with field, row value, vendor value, drift and board', () => {
  const r = drift({ tabelle: { ANDG }, lese: lese({ ANDG: snap('ANDG', 1058101696, 53.63) }), universum });
  assert.equal(r.driftend.length, 1);
  const d = r.driftend[0];
  assert.deepEqual([d.ticker, d.feld, d.zeilenwert, d.anbieterwert, d.abweichungPct, d.gezeigt, d.zurueckgehalten], ['ANDG', 'marketCap', 18540410, 19729661, 6.4, 1058101696, false]);
  assert.deepEqual(d.boards, ['Zyklischer Konsum Rang 47']);
  assert.match(r.zeilen[0], /^Handtabelle greift nicht mehr: Andersen Group Inc\. \(ANDG\), Feld Börsenwert .*18\.540\.410.*19\.729\.661, 6,4 % daneben .*unkorrigierte Anbieterwert 1\.058 Mio\. USD; betroffen: Zyklischer Konsum Rang 47\./);
});

test('the renewed row (new vendor count as a known wrong count) matches again: no drift', () => {
  const r = drift({ tabelle: { ANDG: { ...ANDG, wrongShares: [18540410, 19729661] } }, lese: lese({ ANDG: snap('ANDG', 1058101696, 53.63) }), universum });
  assert.deepEqual(r.driftend, []);
  assert.equal(r.geprueft, 1);
});

test('a stored correction is re-checked against the vendor value it replaced', () => {
  const corrected = snap('JBS', 14114846684.66, 13.18, { marketCap: { source: 'hand-table:shares', yahooValue: 43353812992 } });
  const row = { shares: 1071859412, wrongShares: [3289363700], sharesAsOf: '2026-09-30', reviewBy: '2027-03-01' };
  assert.deepEqual(drift({ tabelle: { JBS: row }, lese: lese({ JBS: corrected }) }).driftend, []);
  const moved = drift({ tabelle: { JBS: { ...row, wrongShares: [3000000000] } }, lese: lese({ JBS: corrected }) });
  assert.equal(moved.driftend.length, 1);
  assert.equal(moved.driftend[0].anbieterwert, 3289363656);
});

test('a withheld row is named with an empty value; an ADS row whose vendor count moved is named too', () => {
  const held = snap('WU', null, 10, { marketCap: { source: 'hand-table:market-cap-hold', yahooValue: 3e9, missing: true } });
  const r = drift({ tabelle: { WU: { shares: 100e6, wrongShares: [200e6], withholdUnverified: true, reviewBy: '2027-01-01' } },
    adsTabelle: { HSAI: { ordinaryPerAds: 8, validFrom: '2026-07-10', yahooOrdinaryShares: 1257137688 } },
    lese: lese({ WU: held, HSAI: snap('HSAI', 2040544768, 12.98, { meta: { impliedSharesOutstanding: 157206846 } }) }) });
  assert.deepEqual(r.driftend.map(d => [d.ticker, d.tabelle, d.zurueckgehalten, d.anbieterwert]), [['WU', 'shares', true, 300000000], ['HSAI', 'ads', false, 157206846]]);
  assert.match(r.zeilen[0], /Der Börsenwert bleibt leer; auf keinem Board/);
  assert.match(r.zeilen[1], /ADS-Handtabelle, erwartete Anbieterzahl 1\.257\.137\.688 Stammaktien/);
});

const HSAI = { ordinaryPerAds: 8, validFrom: '2026-07-10', yahooOrdinaryShares: 1257137688 };
const hsai = (shares, faktor) => drift({ tabelle: {}, adsTabelle: { HSAI }, lese: lese({ HSAI: snap('HSAI', 12.98 * shares * faktor, 12.98, { meta: { impliedSharesOutstanding: shares } }) }) });

test('an ADS row with a matching count but marketCap != price x shares names that ratio, never a deviation below 3 %', () => {
  const r = hsai(1257137688, 1.12);
  assert.equal(r.driftend.length, 1);
  assert.match(r.zeilen[0], /Der Börsenwert des Anbieters liegt 12,0 % über Kurs mal Aktienzahl \(1\.257\.137\.688\), mehr als die erlaubten 3 %/);
  assert.doesNotMatch(r.zeilen[0], /0 % daneben/);
});

test('an ADS row whose count moved +5 % but whose price x shares ratio is 1.12 names the ratio, not a 5 % share drift', () => {
  const r = hsai(Math.round(1257137688 * 1.05), 1.12);
  assert.equal(r.driftend.length, 1);
  assert.match(r.zeilen[0], /liegt 12,0 % über Kurs mal Aktienzahl/);
  assert.doesNotMatch(r.zeilen[0], /5 % daneben|\(erlaubt sind 3 %\)|außerdem/, 'count within the ADS scale: only the factor is a cause');
});

test('an ADS row whose vendor counts ADS equivalents (count / 8) with ratio 1 names the scale change', () => {
  const r = hsai(Math.round(1257137688 / 8), 1);
  assert.equal(r.driftend.length, 1);
  assert.match(r.zeilen[0], /Der Anbieter zählt nicht mehr Stammaktien, sondern heute 157.142.211 statt rund 1.257.137.688/);
  assert.doesNotMatch(r.zeilen[0], /Fache|daneben/);
});

test('an ADS row violating both causes (factor off and vendor counts ADS equivalents) names both (B1)', () => {
  const r = hsai(Math.round(1257137688 / 8), 1.12);
  assert.equal(r.driftend.length, 1);
  assert.match(r.zeilen[0], /liegt 12,0 % über Kurs mal Aktienzahl \(157\.142\.211\), mehr als die erlaubten 3 %; außerdem zählt der Anbieter nicht mehr Stammaktien, sondern heute 157\.142\.211 statt rund 1\.257\.137\.688/);
});

test('a factor just outside the limit (1.0304) prints the violation, never "3 %" read as inside the limit (B2)', () => {
  const r = hsai(1257137688, 1.0304);
  assert.equal(r.driftend.length, 1);
  assert.match(r.zeilen[0], /liegt 3,04 % über Kurs mal Aktienzahl .*mehr als die erlaubten 3 %/);
  assert.doesNotMatch(r.zeilen[0], /Fache/);
  assert.match(hsai(1257137688, 0.9).zeilen[0], /liegt 10,0 % unter Kurs mal Aktienzahl/);
});

test('no snapshot or no price is "not measurable", never drift and never silently fine', () => {
  const r = drift({ tabelle: { ANDG, ABTC: { shares: 72822306, wrongShares: [121819713], reviewBy: '2027-03-31' } }, lese: lese({ ANDG: snap('ANDG', 1e9, null) }) });
  assert.deepEqual(r.driftend, []);
  assert.deepEqual(r.nichtMessbar.map(n => n.ticker).sort(), ['ABTC', 'ANDG']);
  assert.match(r.zeilen.at(-1), /^Nicht messbar heute \(2 Zeilen/);
});

test('CLI: a drifted row is a GitHub warning in the daily run, a missing snapshot folder is no all-clear', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hand-drift-'));
  try {
    const w = (f, v) => { fs.writeFileSync(path.join(tmp, f), JSON.stringify(v)); return path.join(tmp, f); };
    fs.mkdirSync(path.join(tmp, 's'));
    w('s/ANDG.json', snap('ANDG', 1058101696, 53.63));
    const args = ['--tabelle', w('t.json', { ANDG, _holds: {} }), '--ads', w('a.json', {}), '--universum', w('u.json', { rows: universum }), '--datum', '2026-12-05'];
    const cli = extra => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'handtabellen-fristen-melden.js'), ...args, ...extra],
      { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '', FINDASH_SNAPSHOTS_DIR: '' } });
    const ok = cli(['--snapshots', path.join(tmp, 's')]);
    assert.equal(ok.status, 0);
    assert.match(ok.stdout, /^::warning title=Handtabelle Drift::Handtabelle greift nicht mehr: Andersen Group Inc\. \(ANDG\)/m);
    const leer = path.join(tmp, 'leer'); fs.mkdirSync(leer);
    const none = cli(['--snapshots', leer]);
    assert.equal(none.status, 0);
    assert.doesNotMatch(none.stdout, /Alle 0 messbaren/);
    assert.match(none.stdout, /^::warning title=Handtabelle Drift::.*nichts messbar, keine Entwarnung\.$/m);
    const missing = cli(['--snapshots', path.join(tmp, 'fehlt')]);
    assert.equal(missing.status, 0);
    assert.match(missing.stdout, /^::warning title=Handtabelle Drift::.*nicht prüfbar .*keine Entwarnung\.$/m);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
