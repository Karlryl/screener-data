'use strict';
// W7 (19.12.2026): comparison list "Top 20 je Branche nach Umsatzwachstum des jüngsten Quartals".
// Synthetic export trees only; the live export is never read or written here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { buildFeed, validate, build, check, exclusionOf, REL_FILE, ROW_KEYS, EXCLUSION_KEYS } = require('../scripts/write-umsatz-vergleich-export.js');

const DAY = '2026-12-19';
const GEN = '2026-12-19T09:32:26.499Z';
const script = path.resolve(__dirname, '../scripts/write-umsatz-vergleich-export.js');
const workflowFile = path.resolve(__dirname, '../.github/workflows/daily-pull.yml');
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// A row that qualifies: quarter to 30.09.2026 against 30.09.2025, 1 bn USD.
function row(ticker, growth, extra = {}) {
  return { rank: 1, rankGrund: null, ticker, name: ticker + ' Inc.', country: 'United States', track: 'profitable', marketCap: 1e9,
    marketCapCurrency: 'USD', revGrowthYoYPct: growth, revGrowthBasis: 'quarter', revGrowthPeriodEnd: '2026-09-30',
    revGrowthPriorPeriodEnd: '2025-09-30', revGrowthSourcePeriodEnd: '2026-09-30', revGrowthSourcePriorPeriodEnd: '2025-09-30', ...extra };
}
// n qualifying rows with distinct growth n..1, split over both tracks.
function cohort(prefix, n) {
  return Array.from({ length: n }, (_, i) => row(`${prefix}${String(i).padStart(3, '0')}`, n - i, { track: i % 2 ? 'unprofitable' : 'profitable', rank: Math.floor(i / 2) + 1 }));
}
function fullBoard(branch, rows) {
  return { schema: 'findash-export/v1', generated_at: GEN, branch, profitable: rows.filter(r => r.track === 'profitable'), unprofitable: rows.filter(r => r.track === 'unprofitable') };
}
function tree(boards, watcher = null) {
  const v1Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'umsatz-vergleich-'));
  fs.mkdirSync(path.join(v1Dir, 'full'));
  fs.writeFileSync(path.join(v1Dir, 'index.json'), JSON.stringify({ schema: 'findash-export/v1', generated_at: GEN, branches: Object.keys(boards) }));
  for (const [id, rows] of Object.entries(boards)) {
    fs.writeFileSync(path.join(v1Dir, 'full', id + '.json'), JSON.stringify(fullBoard(id, rows)));
    fs.writeFileSync(path.join(v1Dir, id + '.json'), JSON.stringify({ branch: id, top: true })); // a top-level board file
  }
  if (watcher) { fs.mkdirSync(path.join(v1Dir, 'waechter')); fs.writeFileSync(path.join(v1Dir, 'waechter', 'plausibilitaet.json'), JSON.stringify(watcher)); }
  return v1Dir;
}
const feedOf = (boards, watcher = null) => buildFeed({
  index: { generated_at: GEN, branches: Object.keys(boards) },
  fullBoards: Object.fromEntries(Object.entries(boards).map(([id, rows]) => [id, fullBoard(id, rows)])),
  watcher, day: DAY, generatedAt: GEN });
const bytes = feed => Buffer.byteLength(JSON.stringify(feed));

test('pool rules: each exclusion reason by hand, in the order of the backtest filter', () => {
  assert.equal(exclusionOf(row('A', 50), DAY), null);
  assert.equal(exclusionOf(row('A', 50, { rankGrund: 'dupIssuer', rank: null }), DAY), 'zweitnotierung');
  assert.equal(exclusionOf(row('A', 50, { rankGrund: 'zuWenigBelegteAchsen', rank: null }), DAY), null, 'unranked rows stay in the scored cohort, like the backtest');
  assert.equal(exclusionOf(row('A', 50, { revGrowthBasis: 'halfYear' }), DAY), 'keinQuartal');
  assert.equal(exclusionOf(row('A', 50, { revGrowthBasis: 'year' }), DAY), 'keinQuartal');
  assert.equal(exclusionOf(row('A', null), DAY), 'keinQuartal');
  // 183 days is the limit: 19.06.2026 is exactly 183 days before 19.12.2026, 18.06.2026 is 184.
  assert.equal(exclusionOf(row('A', 50, { revGrowthPeriodEnd: '2026-06-19', revGrowthPriorPeriodEnd: '2025-06-19', revGrowthSourcePeriodEnd: '2026-06-19', revGrowthSourcePriorPeriodEnd: '2025-06-19' }), DAY), null);
  assert.equal(exclusionOf(row('A', 50, { revGrowthPeriodEnd: '2026-06-18', revGrowthPriorPeriodEnd: '2025-06-18', revGrowthSourcePeriodEnd: '2026-06-18', revGrowthSourcePriorPeriodEnd: '2025-06-18' }), DAY), 'quartalZuAlt');
  assert.equal(exclusionOf(row('A', 50, { revGrowthPeriodEnd: '2026-12-31' }), DAY), 'quartalZuAlt', 'a quarter after the data day is impossible');
  assert.equal(exclusionOf(row('A', 50, { revGrowthPeriodEnd: null }), DAY), 'quartalZuAlt');
  // 365 +- 15: 350 and 380 days pass, 349 and 381 fail, on the display pair and on the source pair.
  assert.equal(exclusionOf(row('A', 50, { revGrowthPriorPeriodEnd: '2025-10-15' }), DAY), null); // 350 days
  assert.equal(exclusionOf(row('A', 50, { revGrowthPriorPeriodEnd: '2025-10-16' }), DAY), 'vorjahrAbstand'); // 349 days
  assert.equal(exclusionOf(row('A', 50, { revGrowthPriorPeriodEnd: '2025-09-15' }), DAY), null); // 380 days
  assert.equal(exclusionOf(row('A', 50, { revGrowthPriorPeriodEnd: '2025-09-14' }), DAY), 'vorjahrAbstand'); // 381 days
  assert.equal(exclusionOf(row('A', 50, { revGrowthSourcePriorPeriodEnd: '2025-06-30' }), DAY), 'vorjahrAbstand');
  assert.equal(exclusionOf(row('A', -100), DAY), 'umsatzNichtPositiv', 'growth -100 % = current quarter revenue 0');
  assert.equal(exclusionOf(row('A', -99.9), DAY), null);
  assert.equal(exclusionOf(row('A', 50, { marketCap: 799999999 }), DAY), 'unterBoersenwertGrenze');
  assert.equal(exclusionOf(row('A', 50, { marketCap: 8e8 }), DAY), null);
  assert.equal(exclusionOf(row('A', 50, { marketCap: null }), DAY), 'unterBoersenwertGrenze');
});

test('selection: both tracks merged, top 20 by growth, tie by ticker, no lane quota, every row labelled', () => {
  const rows = cohort('P', 45);
  rows.push(row('ZZTIE', 45, { track: 'unprofitable' }), row('AATIE', 45, { track: 'unprofitable' })); // tie with P000 (45)
  rows.push(row('BIG', 9999, { track: 'unprofitable', rank: null, rankGrund: 'zuWenigBelegteAchsen' }));
  const feed = feedOf({ semis: rows });
  const b = feed.boards[0];
  assert.equal(b.kohorteZeilen, 48);
  assert.equal(b.poolZeilen, 48);
  assert.deepEqual(b.rows.map(r => r.ticker).slice(0, 5), ['BIG', 'AATIE', 'P000', 'ZZTIE', 'P001']);
  assert.equal(b.rows.length, 20);
  assert.deepEqual(b.rows.map(r => r.platz), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.equal(b.rows[0].hyperGrowthRang, null);
  assert.equal(b.rows[2].hyperGrowthRang, 1);
  for (const r of b.rows) {
    assert.deepEqual(Object.keys(r), ROW_KEYS);
    assert.equal(r.zeitraum, 'Quartal bis 30.09.2026 gegen Quartal bis 30.09.2025');
  }
  assert.equal(feed.datenstand, DAY);
  assert.equal(b.hinweis, null);
  assert.deepEqual(validate(feed, bytes(feed)), []);
});

test('pool below 40: empty list with a note, never a short list', () => {
  const rows = cohort('Q', 39);
  rows.push(row('OLD', 500, { revGrowthBasis: 'year' }));
  const feed = feedOf({ itsvc: rows });
  const b = feed.boards[0];
  assert.equal(b.poolZeilen, 39);
  assert.deepEqual(b.rows, []);
  assert.match(b.hinweis, /39 erfüllen die Regeln, nötig sind 40/);
  assert.equal(b.ausgeschlossen.keinQuartal, 1);
  assert.equal(EXCLUSION_KEYS.reduce((s, k) => s + b.ausgeschlossen[k], 0) + b.poolZeilen, b.kohorteZeilen);
  assert.deepEqual(validate(feed, bytes(feed)), []);
  assert.equal(feedOf({ x: cohort('R', 40) }).boards[0].rows.length, 20);
});

test('caveats of the board row and of the plausibility watcher are carried verbatim; a watcher of another export is ignored', () => {
  const rows = cohort('H', 40);
  Object.assign(rows[0], {
    g31Hinweis: { code: 'aelteres-quartalspaar', reason: 'Gezeigt wird der ältere Quartalsvergleich.' },
    newerPeriod: { end: '2026-12-31', hint: 'Neuerer Zeitraum veröffentlicht.' },
    valueFlags: [{ field: 'grossProfitQ', firstSeen: '2026-10-01' }, { field: 'revenueQ', firstSeen: '2026-11-26' }, { field: 'marketCap', firstSeen: '2026-11-20' }],
    financialDataReasons: ['Umsatz aus der Börsenmeldung.'],
  });
  const watcher = { exportGeneratedAt: GEN, gekuerzt: {}, faelle: [
    { code: 'wachstum-extrem', board: 'hc', ticker: 'H000', grund: 'Umsatzwachstum außerhalb der Spanne.' },
    { code: 'kurs-alt', board: 'hc', ticker: 'H000', grund: 'nicht relevant hier' },
    { code: 'wachstum-extrem', board: 'other', ticker: 'H000', grund: 'anderes Board' }] };
  const feed = feedOf({ hc: rows }, watcher);
  assert.equal(feed.plausibilitaetGelesen, true);
  assert.deepEqual(feed.boards[0].rows[0].hinweise, [
    { quelle: 'g31Hinweis', text: 'Gezeigt wird der ältere Quartalsvergleich.' },
    { quelle: 'newerPeriod', text: 'Neuerer Zeitraum veröffentlicht.' },
    { quelle: 'valueFlags', text: 'Dieser Wert hat sich seit 20.11.2026 um mehr als das Dreifache verändert und wird noch geprüft.' },
    { quelle: 'financialDataReasons', text: 'Umsatz aus der Börsenmeldung.' },
    { quelle: 'plausibilitaet:wachstum-extrem', text: 'Umsatzwachstum außerhalb der Spanne.' }]);
  const stale = feedOf({ hc: rows }, { ...watcher, exportGeneratedAt: '2026-12-18T09:47:34.241Z' });
  assert.equal(stale.plausibilitaetGelesen, false);
  assert.ok(!stale.boards[0].rows[0].hinweise.some(h => h.quelle.startsWith('plausibilitaet')));
  const cut = feedOf({ hc: rows }, { ...watcher, gekuerzt: { 'wachstum-extrem': 3 } });
  assert.equal(cut.plausibilitaetGelesen, false, 'a truncated case list could miss a row, so it is not used at all');
});

test('no data day: nothing is built or written', () => {
  const v1Dir = tree({ semis: cohort('D', 41) });
  assert.throws(() => build({ v1Dir, day: null, generatedAt: GEN }), /no valid data day/);
  assert.equal(fs.existsSync(path.join(v1Dir, REL_FILE)), false);
  const r = spawnSync(process.execPath, [script], { cwd: v1Dir, encoding: 'utf8', env: { ...process.env, RUN_DATE_UTC: '' } });
  assert.notEqual(r.status, 0);
});

test('build writes exactly one new file; every other file of the tree keeps its bytes', () => {
  const watcher = { exportGeneratedAt: GEN, gekuerzt: {}, faelle: [] };
  const v1Dir = tree({ semis: cohort('S', 50), energy: cohort('E', 12) }, watcher);
  const list = dir => fs.readdirSync(dir, { recursive: true }).map(String).filter(f => fs.statSync(path.join(dir, f)).isFile()).sort();
  const before = Object.fromEntries(list(v1Dir).map(f => [f, sha(path.join(v1Dir, f))]));
  build({ v1Dir, day: DAY, generatedAt: GEN });
  const after = Object.fromEntries(list(v1Dir).map(f => [f, sha(path.join(v1Dir, f))]));
  const added = Object.keys(after).filter(f => !(f in before));
  assert.deepEqual(added, [REL_FILE]);
  for (const [f, h] of Object.entries(before)) assert.equal(after[f], h, f);
  assert.deepEqual(check({ v1Dir }), []);
});

// Watcher made red on purpose, on test data only: every tamper must turn --check red.
test('--check is red for every tampered file (sorted order, age, pair, size, note, labels, stale rebuild)', () => {
  const v1Dir = tree({ semis: cohort('T', 50), small: cohort('U', 10) });
  build({ v1Dir, day: DAY, generatedAt: GEN });
  const file = path.join(v1Dir, REL_FILE);
  const good = fs.readFileSync(file, 'utf8');
  const tamper = (fn, pattern) => {
    const feed = JSON.parse(good);
    fn(feed);
    fs.writeFileSync(file, JSON.stringify(feed));
    const errs = check({ v1Dir });
    assert.ok(errs.some(e => pattern.test(e)), `${pattern}: ${errs.join(' | ')}`);
  };
  tamper(f => { const r = f.boards[0].rows; [r[0], r[1]] = [r[1], r[0]]; r[0].platz = 1; r[1].platz = 2; }, /not sorted/);
  tamper(f => { const r = f.boards[0].rows[3]; r.revGrowthPeriodEnd = '2026-05-31'; r.revGrowthPriorPeriodEnd = '2025-05-31'; r.zeitraum = 'Quartal bis 31.05.2026 gegen Quartal bis 31.05.2025'; }, /older than 183/);
  tamper(f => { f.boards[0].rows[3].revGrowthPriorPeriodEnd = '2025-06-30'; }, /year-ago quarter/);
  tamper(f => { f.boards[0].rows.pop(); }, /19 rows, expected 20/);
  tamper(f => { f.boards[1].rows = [f.boards[0].rows[0]]; }, /empty list with a note/);
  tamper(f => { f.boards[0].rows[0].zeitraum = 'ein Jahr später'; }, /period label/);
  tamper(f => { f.boards[0].rows[5].revGrowthYoYPct = 44.5; }, /differs from a rebuild/);
  tamper(f => { f.boards[0].rows[5].marketCap = 5e8; }, /below floor/);
  tamper(f => { f.boards[0].ausgeschlossen.keinQuartal = 3; }, /cohort = pool \+ exclusions/);
  fs.writeFileSync(file, good);
  assert.deepEqual(check({ v1Dir }), []);
  fs.rmSync(file);
  assert.deepEqual(check({ v1Dir }), ['file missing: ' + REL_FILE]);
});

test('workflow wiring: fail-soft step after the plausibility watcher and rule40, removes only vergleich/, before the deploy', () => {
  const yml = fs.readFileSync(workflowFile, 'utf8');
  const at = name => { const i = yml.indexOf('- name: ' + name); assert.ok(i > 0, name); return i; };
  const step = at('Build and check Umsatzwachstum comparison list (additive, fail-soft)');
  assert.ok(at('Plausibility watcher (reporting only)') < step);
  assert.ok(at('Verify rule40 board (additive, fail-soft)') < step);
  assert.ok(step < at('Oeffentlicher-Baum-Waechter'));
  const body = yml.slice(step, yml.indexOf('- name:', step + 10));
  assert.match(body, /node scripts\/write-umsatz-vergleich-export\.js &&\n\s+node scripts\/write-umsatz-vergleich-export\.js --check/);
  assert.match(body, /\|\| \{ rm -rf outputs\/findash-export\/v1\/vergleich; echo "::warning::[^"]+"; false; \} \|\| true/);
  assert.equal((yml.match(/write-umsatz-vergleich-export\.js/g) || []).length, 2, 'only this step runs the writer');
});
