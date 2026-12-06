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

// Class check (review of #185, a and b): whatever the sentence prints next to the 3 % limit must be above the limit.
const printedPct = line => Number(/(?:liegt|rechnet heute mit [\d.]+,) ([\d.]+(?:,\d+)?) % (?:über|unter|daneben)/.exec(line)[1].replace(/\./g, '').replace(',', '.'));
const sharesAt = faktor => drift({ tabelle: { X: { shares: 100e6, wrongShares: [200e6], reviewBy: '2027-01-01' } },
  lese: lese({ X: snap('X', 10 * 100e6 * faktor, 10) }) });
test('a deviation just above the 3 % limit never prints as the limit itself, on ADS and on share-count rows (class)', () => {
  const up = [1.03004, 1.0300004, 1.0304, 1.03 + 1e-9, 1.0305, 1.04];
  const down = [0.96996, 0.9695, 0.9];
  for (const f of [...up, ...down]) {
    const ads = hsai(1257137688, f).zeilen[0];
    assert.ok(printedPct(ads) > 3, 'ADS factor ' + f + ': ' + ads.slice(100, 200));
    // Share-count rows measure against the nearest count, a/b - 1 (the ratio of the vendor count to the row count).
    const r = sharesAt(f), line = r.zeilen[0];
    if (Math.abs(f - 1) * 100 > 3 && r.driftend.length) assert.ok(printedPct(line) > 3, 'shares factor ' + f + ': ' + line.slice(100, 220));
  }
  assert.match(sharesAt(1.0304).zeilen[0], /103\.040\.000, 3,04 % daneben \(erlaubt sind 3 %\)/);
  assert.match(hsai(1257137688, 1.03004).zeilen[0], /liegt 3,004 % über Kurs mal Aktienzahl/);
});

test('the drift result documents zaehltStammaktien and carries it for ADS rows only (B1/2b)', () => {
  assert.equal(hsai(Math.round(1257137688 / 8), 1.12).driftend[0].zaehltStammaktien, false);
  assert.equal(hsai(1257137688, 1.12).driftend[0].zaehltStammaktien, true);
  assert.equal(sharesAt(1.2).driftend[0].zaehltStammaktien, null);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'lib', 'handtabellen-fristen.js'), 'utf8'), /@returns[^\n]*zaehltStammaktien/);
});

// Review of #181 (3): the drift report must not call a strict row fine that the production guard holds.
test('a strict row the guard holds (past reviewBy, or no USD price) is never fine, even when its share count matches', () => {
  const guard = require('../lib/market-cap-guard.js');
  const row = guard.table.QH; // a real withholdUnverified row: the guard only knows its own table
  const qh = (asOf, unit) => ({ meta: { ticker: 'QH', name: 'QH', tradingCurrencyOriginal: 'USD' },
    marketCap: { value: row.shares * 5, source: 'yahoo_quoteSummary', asOf }, price: { regularMarketPrice: 5, currencyUnit: unit } });
  const run = s => drift({ tabelle: { QH: row }, lese: lese({ QH: s }) });
  const ok = run(qh('2026-12-05T10:00:00Z', 'USD'));
  assert.deepEqual([ok.driftend.length, ok.nichtMessbar.length], [0, 0], 'positive control: inside reviewBy, USD price, matching count is fine');
  for (const [name, s] of [['past reviewBy', qh('2099-01-01T10:00:00Z', 'USD')], ['price not in USD', qh('2026-12-05T10:00:00Z', 'TWD')]]) {
    const r = run(s);
    assert.deepEqual(r.nichtMessbar.map(n => n.ticker), ['QH'], name);
    assert.match(r.zeilen.at(-1), /QH \(die Zahl passt, aber der Wächter hält den Börsenwert zurück/, name);
  }
});

// Review of #186 (M1): the percent comes from the unrounded vendor count, the number the applier decides on.
test('a share-count violation inside the half-share rounding window never prints as the limit (M1)', () => {
  const b = 2750940, count = 1.03 * b + 0.25; // 3,000009 % over the row count; rounded to whole shares it would sit inside 3 %
  const r = drift({ tabelle: { X: { shares: b, wrongShares: [200e6], reviewBy: '2027-01-01' } }, lese: lese({ X: snap('X', 10 * count, 10) }) });
  assert.equal(r.driftend.length, 1);
  assert.match(r.zeilen[0], /3,0000\d+ % daneben \(erlaubt sind 3 %\)/);
  assert.ok(printedPct(r.zeilen[0]) > 3);
});

// Review of #186 (N1, N2, round 2): the whole printed report line is checked, not only the reason field.
const dayLabel = d => d.split('-').reverse().join('.');
const qhLine = (asOf, unit) => {
  const row = require('../lib/market-cap-guard.js').table.QH;
  const s = { meta: { ticker: 'QH', name: 'QH', tradingCurrencyOriginal: 'USD' }, marketCap: { value: row.shares * 5, source: 'yahoo_quoteSummary', ...(asOf ? { asOf } : {}) },
    price: { regularMarketPrice: 5, currencyUnit: unit } };
  const r = drift({ tabelle: { QH: row }, lese: lese({ QH: s }) });
  assert.deepEqual(r.driftend, []);
  return r.zeilen.at(-1);
};
const nm = grund => new RegExp('^Nicht messbar heute \\(1 Zeilen der Börsenwert-Handtabellen\\): QH \\(' + grund + '\\)\\.$');
test('a held strict row names its real cause in one short sentence without doubled parentheses (N2)', () => {
  const reviewBy = dayLabel(require('../lib/market-cap-guard.js').table.QH.reviewBy);
  const base = 'die Zahl passt, aber der Wächter hält den Börsenwert zurück, weil ';
  const cases = [['no data day', qhLine(undefined, 'USD'), 'der Datentag fehlt'],
    ['past reviewBy', qhLine('2099-01-01T10:00:00Z', 'USD'), 'die Frist ' + reviewBy.replace(/\./g, '\\.') + ' überschritten ist'],
    ['price not in USD', qhLine('2026-12-05T10:00:00Z', 'TWD'), 'kein Kurs in USD belegt ist']];
  for (const [name, line, cause] of cases) {
    assert.match(line, nm(base + cause), name + ': ' + line);
    assert.ok(line.length < 200, name + ' line too long: ' + line.length);
    assert.doesNotMatch(line, /Börsenwert nicht verlässlich/, name);
    assert.match(line, /QH \([^()]*\)\.$/, name + ": no parentheses inside the row bracket");
  }
});

test('a guard that cannot be loaded makes a strict row "nicht prüfbar", never a crash, a pass or a claimed hold (N1)', () => {
  const key = require.resolve('../lib/market-cap-guard.js'), saved = require.cache[key];
  require.cache[key] = { id: key, filename: key, loaded: true, get exports() { throw new Error('Handtabelle ungültig (QH)'); } };
  try {
    const row = { shares: 100e6, wrongShares: [200e6], withholdUnverified: true, reviewBy: '2027-01-01' };
    const r = drift({ tabelle: { X: row }, lese: lese({ X: snap('X', 10 * 100e6, 10) }) });
    assert.deepEqual(r.driftend, []);
    assert.match(r.zeilen.at(-1), /^Nicht messbar heute \(1 Zeilen der Börsenwert-Handtabellen\): X \(nicht prüfbar, weil sich der Wächter nicht laden ließ: Handtabelle ungültig QH\)\.$/);
    assert.doesNotMatch(r.zeilen.at(-1), /hält den Börsenwert zurück/);
  } finally { if (saved) require.cache[key] = saved; else delete require.cache[key]; }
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
