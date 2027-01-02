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
const { buildFeed, validate, build, check, main, hinweiseOf, exclusionOf: exclude, newestQuarter, REL_FILE, ROW_KEYS, SPLIT_ROW_KEYS, EXCLUSION_KEYS } = require('../scripts/write-umsatz-vergleich-export.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');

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
function sourceOf(r) {
  return r.quarterSource || { revenueQ: [r.revGrowthYoYPct === null ? null : 100 + r.revGrowthYoYPct, 100],
    revenueQEnds: [r.revGrowthSourcePeriodEnd, r.revGrowthSourcePriorPeriodEnd],
    reportedRevenueQEnds: [r.revGrowthPeriodEnd, r.revGrowthPriorPeriodEnd], marketCap: r.marketCap };
}
const exclusionOf = (r, day) => exclude(r, day, sourceOf(r));
function fullBoard(branch, rows) {
  const tracks = { profitable: rows.filter(r => r.track === 'profitable'), unprofitable: rows.filter(r => r.track === 'unprofitable') };
  return { schema: 'findash-export/v1', generated_at: GEN, coverage: { generated_at: GEN }, branch, ...tracks,
    cohortDelivery: { cap: null, fullBoard: null, ...Object.fromEntries(Object.entries(tracks).map(([k, rs]) => [k, { delivered: rs.length, total: rs.length, truncated: false }])) } };
}
function inputOf(boards, watcherPatch = {}) {
  const fullBoards = Object.fromEntries(Object.entries(boards).map(([id, rows]) => [id, fullBoard(id, rows)]));
  const total = Object.values(boards).reduce((n, rows) => n + rows.length, 0);
  const counts = Object.fromEntries(Object.entries(fullBoards).map(([id, b]) => [id, { profitable: b.profitable.length, unprofitable: b.unprofitable.length }]));
  const watcher = { exportGeneratedAt: GEN, generatedAt: GEN, status: 'ok', vollstaendig: true,
    quellen: { boardZeilen: total, snapshotsGelesen: total, snapshotsFehlend: 0, boardsErwartet: Object.keys(boards).length, boardsGelesen: Object.keys(boards).length, boardsAbweichend: [] },
    gekuerzt: {}, faelle: [], ...watcherPatch };
  watcher.zusammenfassung ||= Object.fromEntries(['wachstum-extrem', 'doppelte-firma', 'boersenwert-sprung', 'quartalspaar-abstand'].map(code => [code, watcher.faelle.filter(c => c.code === code).length]));
  return { index: { generated_at: GEN, coverage: { generated_at: GEN }, branches: Object.keys(boards), counts,
    boardStatus: Object.fromEntries(Object.keys(boards).map(b => [b, 'core'])) }, fullBoards,
    quarterBoards: Object.fromEntries(Object.entries(boards).map(([id, rs]) => [id, Object.fromEntries(rs.map(r => [r.ticker, sourceOf(r)]))])),
    watcher, day: DAY, generatedAt: GEN };
}
function tree(boards, watcher = {}) {
  const input = inputOf(boards, watcher);
  const v1Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'umsatz-vergleich-'));
  fs.mkdirSync(path.join(v1Dir, 'full'));
  fs.mkdirSync(path.join(v1Dir, 'history'));
  fs.writeFileSync(path.join(v1Dir, 'index.json'), JSON.stringify(input.index));
  for (const [id, rows] of Object.entries(boards)) {
    fs.writeFileSync(path.join(v1Dir, 'full', id + '.json'), JSON.stringify(input.fullBoards[id]));
    fs.writeFileSync(path.join(v1Dir, id + '.json'), JSON.stringify({ branch: id, top: true }));
    const h = { date: DAY, board: id, cohortCount: input.index.counts[id], cohort: Object.fromEntries(['profitable', 'unprofitable'].map(track => [track,
      rows.filter(r => r.track === track).map(r => ({ ticker: r.ticker, track, pit: sourceOf(r) }))])) };
    fs.writeFileSync(path.join(v1Dir, 'history', id + '.json'), JSON.stringify(h));
  }
  fs.mkdirSync(path.join(v1Dir, 'waechter'));
  fs.writeFileSync(path.join(v1Dir, 'waechter', 'plausibilitaet.json'), JSON.stringify(input.watcher));
  return v1Dir;
}
const options = v1Dir => ({ v1Dir, day: DAY, generatedAt: GEN, historyDir: path.join(v1Dir, 'history') });
const feedOf = (boards, watcher = {}) => buildFeed(inputOf(boards, watcher));
const bytes = feed => Buffer.byteLength(JSON.stringify(feed));

test('pool rules: each exclusion reason by hand, in the order of the backtest filter', () => {
  assert.equal(exclusionOf(row('A', 50), DAY), null);
  assert.equal(exclusionOf(row('A', 50, { rankGrund: 'dupIssuer', rank: null }), DAY), 'zweitnotierung');
  assert.equal(exclusionOf(row('A', 50, { rankGrund: 'zuWenigBelegteAchsen', rank: null }), DAY), null, 'unranked rows stay in the scored cohort, like the backtest');
  assert.equal(exclusionOf(row('A', 50, { revGrowthBasis: 'halfYear' }), DAY), 'keinQuartal');
  assert.equal(exclusionOf(row('A', 50, { revGrowthBasis: 'year' }), DAY), null);
  assert.equal(exclusionOf(row('A', null), DAY), 'keinQuartal');
  // 183 days is the limit: 19.06.2026 is exactly 183 days before 19.12.2026, 18.06.2026 is 184.
  assert.equal(exclusionOf(row('A', 50, { revGrowthPeriodEnd: '2026-06-19', revGrowthPriorPeriodEnd: '2025-06-19', revGrowthSourcePeriodEnd: '2026-06-19', revGrowthSourcePriorPeriodEnd: '2025-06-19' }), DAY), null);
  assert.equal(exclusionOf(row('A', 50, { revGrowthPeriodEnd: '2026-06-18', revGrowthPriorPeriodEnd: '2025-06-18', revGrowthSourcePeriodEnd: '2026-06-18', revGrowthSourcePriorPeriodEnd: '2025-06-18' }), DAY), 'quartalZuAlt');
  assert.equal(exclusionOf(row('A', 50, { revGrowthPeriodEnd: '2026-12-31' }), DAY), 'quartalZuAlt', 'a quarter after the data day is impossible');
  assert.equal(exclusionOf(row('A', 50, { revGrowthPeriodEnd: null, revGrowthSourcePeriodEnd: null }), DAY), 'quartalZuAlt');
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
  assert.equal(exclusionOf(row('A', 50, { marketCap: null }), DAY), 'ohneBoersenwert', 'an unknown market value is not one below the floor');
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
  rows.push(row('OLD', 500, { quarterSource: { revenueQ: [] } }));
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

test('a row without a market value is counted under its own reason, which appears only where it occurs', () => {
  const plain = feedOf({ x: cohort('R', 40) });
  assert.deepEqual(Object.keys(plain.boards[0].ausgeschlossen), EXCLUSION_KEYS);
  const feed = feedOf({ x: [...cohort('R', 40), row('NOCAP', 70, { marketCap: null })] }), b = feed.boards[0];
  assert.deepEqual([b.ausgeschlossen.ohneBoersenwert, b.ausgeschlossen.unterBoersenwertGrenze, b.poolZeilen], [1, 0, 40]);
  assert.deepEqual(validate(feed, bytes(feed)), []);
  b.ausgeschlossen.ohneBoersenwert = 2;
  assert.match(validate(feed, bytes(feed)).join(), /cohort = pool \+ exclusions does not hold/);
});

test('all source caveats retain their full fields and periods; grouped cases reach every member', () => {
  const rows = cohort('H', 40);
  const caveats = {
    g31Hinweis: { code: 'aelteres-quartalspaar', reason: 'Gezeigt wird der ältere Quartalsvergleich.' },
    newerPeriod: { end: '2026-12-31', hint: 'Neuerer Zeitraum veröffentlicht.' },
    valueFlags: [{ field: 'grossProfitQ', firstSeen: '2026-10-01' }, { field: 'revenueQ', periodEnd: '2025-09-30', factor: 4, firstSeen: '2026-11-26' }, { field: 'marketCap', factor: 5, firstSeen: '2026-11-20' }],
    financialDataReasons: ['Umsatz aus der Börsenmeldung.'], anotherNote: { text: 'Zusätzliche Einschränkung', periodEnd: '2026-09-30' },
    nested: { value: 3, hint: 'Ein verschachtelter Hinweis.' }, revGrowthReason: 'Andere Anzeigeperiode.' };
  Object.assign(rows[0], caveats);
  const cases = [
    { code: 'wachstum-extrem', board: 'hc', ticker: 'H000', grund: 'Umsatzwachstum außerhalb der Spanne.', werte: { periodEnd: '2025-12-31' } },
    { code: 'boersenwert-sprung', board: 'hc', ticker: 'H000', grund: 'Börsenwertsprung.' },
    { code: 'doppelte-firma', board: 'hc', ticker: 'H001', grund: 'Zwei Notierungen.', werte: { zeilen: [{ board: 'hc', ticker: 'H001' }, { board: 'hc', ticker: 'H000' }] } },
  ];
  const feed = feedOf({ hc: rows }, { faelle: cases });
  const notes = feed.boards[0].rows[0].hinweise;
  for (const [key, value] of Object.entries(caveats)) assert.deepEqual(notes.find(n => n.quelle === key)?.details, value, key);
  for (const c of cases) assert.deepEqual(notes.find(n => n.quelle === 'plausibilitaet:' + c.code)?.details, c);
  assert.ok(feed.boards[0].rows[1].hinweise.some(n => n.quelle === 'plausibilitaet:doppelte-firma'));
  assert.equal(feed.plausibilitaetGelesen, true);
});

test('newest anchor only: negative and empty newest values never fall back, year display does not exclude', () => {
  const input = inputOf({ hc: cohort('Q', 40) });
  const add = (ticker, current, basis) => {
    const r = row(ticker, 23075, { revGrowthBasis: basis });
    input.fullBoards.hc.profitable.push(r);
    input.quarterBoards.hc[ticker] = { revenueQ: [current, 238935000, 1000000, 1031000],
      revenueQEnds: ['2026-09-30', '2026-06-30', '2025-09-30', '2025-06-30'] };
    return r;
  };
  const vir = add('VIR-LIKE', -200000, 'quarter');
  const empty = add('EMPTY', null, 'quarter');
  const annual = add('ANNUAL-DISPLAY', 2000000, 'year');
  for (const r of [vir, empty]) assert.notEqual(exclude(r, DAY, input.quarterBoards.hc[r.ticker]), null);
  assert.equal(exclude(annual, DAY, input.quarterBoards.hc[annual.ticker]), null);
  const boards = { hc: [...input.fullBoards.hc.profitable, ...input.fullBoards.hc.unprofitable] };
  for (const r of boards.hc) r.quarterSource = input.quarterBoards.hc[r.ticker];
  const feed = feedOf(boards);
  assert.equal(feed.boards[0].poolZeilen, 41);
  assert.ok(!feed.boards[0].rows.some(r => ['VIR-LIKE', 'EMPTY'].includes(r.ticker)));
  assert.equal(feed.boards[0].rows[0].ticker, 'ANNUAL-DISPLAY');
  assert.equal(feed.boards[0].rows[0].revGrowthYoYPct, 100);
  assert.equal(feed.boards[0].rows[0].revGrowthPeriodEnd, '2026-09-30');
  const tie = newestQuarter({ revenueQ: [200, 100, 50], revenueQEnds: ['2026-09-30', '2025-10-01', '2025-09-29'] });
  assert.equal(tie.prior, 100, 'equidistant partner keeps first (younger) stored entry');
  assert.equal(exclude(annual, DAY, { revenueQ: [2, 0, 1], revenueQEnds: ['2026-09-30', '2025-09-30', '2025-09-29'] }), 'umsatzNichtPositiv', 'never skip a nonpositive closest partner');
});

test('red-once: incomplete or misdated input blocks building; restored input passes', () => {
  const good = inputOf({ a: cohort('A', 40), b: cohort('B', 40) });
  const mutations = [
    [i => i.fullBoards.a.profitable.pop(), /cohortDelivery/],
    [i => { i.index.branches.pop(); delete i.fullBoards.b; }, /incomplete boards/],
    [i => { delete i.fullBoards.a; }, /incomplete boards/],
    [i => { i.day = '2026-12-20'; }, /data day/],
    [i => { i.index.generated_at = '2026-12-18T09:32:26.499Z'; }, /data day/],
    [i => { i.fullBoards.a.generated_at = '2026-12-19T08:00:00Z'; }, /another export run/],
    [i => { delete i.fullBoards.a.generated_at; }, /another export run/],
    [i => { i.fullBoards.a.coverage.generated_at = '2026-12-19T08:00:00Z'; }, /another export run/],
    [i => { delete i.quarterBoards.a.A000; }, /missing quarterly source/],
  ];
  for (const [mutate, pattern] of mutations) {
    const bad = structuredClone(good); mutate(bad);
    assert.throws(() => buildFeed(bad), pattern);
    assert.deepEqual(validate(buildFeed(good), bytes(buildFeed(good))), []);
  }
});

test('stored duration and source/display period guards remain active on the newest pair', () => {
  const r = row('DURATION', 50);
  const snapshot = { timeseries: { revenueQ: [{ value: 150 }, { value: 100 }], revenueQEnds: ['2026-09-30', '2025-09-30'] },
    meta: { statementPeriods: { revenueQ: [{ end: '2026-09-30', duration: '6M' }, { end: '2025-09-30', duration: '6M' }] } } };
  const source = { ...snapshot.timeseries, snapshot };
  assert.equal(exclude(r, DAY, source), 'keinQuartal');
  snapshot.meta.statementPeriods.revenueQ[0].duration = '3M';
  assert.equal(exclude(r, DAY, source), 'keinQuartal');
  snapshot.meta.statementPeriods.revenueQ[1].duration = '3M';
  assert.equal(exclude(r, DAY, source), null);
  source.reportedRevenueQEnds = ['2026-09-30', '2025-06-30'];
  assert.equal(exclude(r, DAY, source), 'vorjahrAbstand');
});

test('production uses the prepared snapshot path; wrong source binding blocks, history replay never falls back', () => {
  const fixture = path.resolve(__dirname, 'fixtures/export-w8/snapshot-files/CBDK.JK.json');
  const fixtureHash = sha(fixture);
  const prepared = prepareSnapshot(JSON.parse(fs.readFileSync(fixture, 'utf8')));
  const realRow = row(prepared.meta.ticker, 0, { marketCap: prepared.marketCap.value,
    quarterSource: { ...prepared.timeseries, marketCap: prepared.marketCap.value } });
  const rows = [...cohort('SNAP', 40), realRow], v1Dir = tree({ a: rows });
  const snapshotsDir = path.join(v1Dir, 'snapshots');
  fs.mkdirSync(snapshotsDir);
  for (const r of rows) {
    if (r === realRow) {
      fs.copyFileSync(fixture, path.join(snapshotsDir, r.ticker + '.json'));
      continue;
    }
    const source = sourceOf(r);
    fs.writeFileSync(path.join(snapshotsDir, r.ticker + '.json'), JSON.stringify({
      meta: { ticker: r.ticker, reportingCurrency: 'USD', fetchedAt: GEN },
      marketCap: { value: r.marketCap }, timeseries: {
        revenueQ: source.revenueQ.map(value => ({ value, currency: 'USD' })), revenueQEnds: source.revenueQEnds } }));
  }
  const opts = { v1Dir, snapshotsDir, day: DAY, generatedAt: GEN };
  const result = build(opts);
  const actual = result.feed.boards[0].rows.find(r => r.ticker === realRow.ticker);
  const pair = newestQuarter({ ...prepared.timeseries, snapshot: prepared });
  assert.ok(actual, 'unchanged real snapshot reaches the selected output');
  assert.equal(actual.marketCap, prepared.marketCap.value);
  assert.equal(actual.revGrowthYoYPct, (pair.current / pair.prior - 1) * 100);
  assert.equal(sha(path.join(snapshotsDir, realRow.ticker + '.json')), fixtureHash);
  assert.deepEqual(check(opts), []);
  const file = path.join(snapshotsDir, realRow.ticker + '.json'), good = fs.readFileSync(file, 'utf8');
  const outputHash = sha(result.file);
  for (const mutate of [s => { s.marketCap.value = 10; }, s => { s.meta.ticker = 'WRONG'; }]) {
    const bad = JSON.parse(good); mutate(bad);
    fs.writeFileSync(file, JSON.stringify(bad));
    assert.throws(() => build(opts), /snapshot does not match export/);
    assert.equal(sha(result.file), outputHash, 'bad binding aborts before writing');
    fs.writeFileSync(file, good);
    assert.deepEqual(check(opts), []);
  }
  assert.equal(sha(fixture), fixtureHash, 'source fixture stays untouched');
  const historyFile = path.join(v1Dir, 'history', 'a.json');
  const h = JSON.parse(fs.readFileSync(historyFile, 'utf8')); h.date = '2026-12-18';
  fs.writeFileSync(historyFile, JSON.stringify(h));
  assert.throws(() => build({ ...options(v1Dir), snapshotsDir }), /historical source day/);
});

test('hint text is readable, lists split, shadows and null reasons remain details only', () => {
  const r = { financialDataReasons: ['Erster echter Hinweis.', 'Zweiter echter Hinweis.'],
    lamps: ['unprofit', 'lowRoic'], valueFlags: [{ field: 'revenueQ', periodEnd: '2025-09-30', factor: 4 }],
    annualPairsShadow: { growth: { reason: 'Nur eine Hilfsrechnung.', today: 10 } },
    overviewPeriod: { reason: null }, g31OverviewShadow: { reason: 'Nur eine Hilfsrechnung.' },
    marketCapClassesShadow: { reason: null }, nested: { reason: null },
    fcfMarginReason: 'stale', athReason: 'not-seeded', price12mReason: 'short-series:2026-02-16' };
  const notes = hinweiseOf(r, []);
  for (const [key, value] of Object.entries(r)) assert.deepEqual(notes.find(n => n.quelle === key)?.details, value);
  assert.deepEqual(notes.filter(n => n.quelle === 'financialDataReasons').map(n => n.text), r.financialDataReasons);
  assert.deepEqual(notes.filter(n => n.quelle === 'lamps').map(n => n.text), ['Unprofitabel', 'Schwache Kapitalrendite']);
  assert.match(notes.find(n => n.quelle === 'valueFlags').text, /Quartalsumsatz.*30\.09\.2025/);
  assert.deepEqual(hinweiseOf({ lampsUnjudged: ['shortRunway'] }, []), [{ quelle: 'lampsUnjudged', text: 'Kasse knapp: nicht beurteilbar', details: ['shortRunway'] }]);
  for (const key of ['annualPairsShadow', 'overviewPeriod', 'g31OverviewShadow', 'marketCapClassesShadow', 'nested']) {
    assert.ok(notes.filter(n => n.quelle === key).every(n => !Object.hasOwn(n, 'text')), key);
  }
  assert.ok(notes.filter(n => n.quelle.endsWith('Reason')).every(n => /\s/.test(n.text)), 'codes become German explanations');
  const feed = feedOf({ a: cohort('H', 40) });
  for (const text of ['{"reason":null}', '["unprofit"]']) {
    feed.boards[0].rows[0].hinweise = [{ quelle: 'test', text, details: r }];
    assert.match(validate(feed, bytes(feed)).join(), /hinweise/);
  }
  feed.boards[0].rows[0].hinweise = notes;
  assert.deepEqual(validate(feed, bytes(feed)), []);
});

test('capped zero-revenue cases distinguish annual from newest quarterly revenue', () => {
  const annual = row('ANNUAL-MISSING', 200, { annualRev: null });
  const missing = row('QUARTER-MISSING', 300, { quarterSource: {
    revenueQ: [null, 400, 100, 100], revenueQEnds: ['2026-09-30', '2026-06-30', '2025-09-30', '2025-06-30'] } });
  const watcher = { gekuerzt: { 'umsatz-null-mit-boersenwert': 110 },
    faelle: [{ code: 'umsatz-null-mit-boersenwert', board: 'a', ticker: annual.ticker,
      werte: { feld: 'annualRev', wert: null }, grund: 'Der neueste Jahresumsatz fehlt.' }] };
  const feed = feedOf({ a: [...cohort('Z', 40), annual, missing] }, watcher);
  assert.equal(feed.boards[0].poolZeilen, 41);
  assert.ok(feed.boards[0].rows.some(r => r.ticker === annual.ticker));
  assert.ok(!feed.boards[0].rows.some(r => r.ticker === missing.ticker));
  assert.equal(feed.boards[0].ausgeschlossen.keinQuartal, 1);
});

// Optional frozen replay input for this build; never reads a live export or writes the fixture.
if (process.env.W7_REPLAY_V1) test('19.12 replay contains no JSON object or array hint texts', () => {
  const v1Dir = path.resolve(process.env.W7_REPLAY_V1);
  const feed = JSON.parse(fs.readFileSync(path.join(v1Dir, REL_FILE), 'utf8'));
  assert.equal(feed.datenstand, DAY);
  assert.equal(feed.boards.flatMap(b => b.rows).length, 260);
  for (const b of feed.boards) for (const r of b.rows) for (const n of r.hinweise) {
    if (!Object.hasOwn(n, 'text')) continue;
    assert.equal(typeof n.text, 'string');
    let parsed;
    try { parsed = JSON.parse(n.text); } catch { continue; }
    assert.ok(parsed === null || typeof parsed !== 'object', `${r.ticker}/${n.quelle}`);
  }
  assert.deepEqual(validate(feed, bytes(feed)), []);
});

test('red-once: watcher failure, missing file, stale stamp and partial relevant checks block the file', () => {
  const mutations = [
    i => { i.watcher = {}; }, i => { i.watcher.status = 'fehler'; },
    i => { i.watcher.fehler = 'contradictory failure'; }, i => { i.watcher.vollstaendig = false; },
    i => { i.watcher.exportGeneratedAt = '2026-12-18T09:32:26.499Z'; },
    i => { i.watcher.quellen.snapshotsFehlend = 1; }, i => { i.watcher.quellen.boardsGelesen--; },
    i => { i.watcher.gekuerzt['wachstum-extrem'] = 1; },
    i => { i.watcher.zusammenfassung['boersenwert-sprung'] = 1; },
    i => { i.watcher.zusammenfassung['quartalspaar-abstand'] = null; },
    i => { i.watcher.zusammenfassung['boersenwert-sprung'] = null; }, // only a named change of the source explains it
    i => { i.watcher.quellenwechsel = true; i.watcher.zusammenfassung['quartalspaar-abstand'] = null; },
  ];
  const changed = inputOf({ a: cohort('A', 40) }); changed.watcher.zusammenfassung['boersenwert-sprung'] = null; changed.watcher.quellenwechsel = true;
  assert.equal(buildFeed(changed).boards[0].rows.length, 20);
  for (const mutate of mutations) {
    const good = inputOf({ a: cohort('A', 40) }), bad = structuredClone(good); mutate(bad);
    assert.throws(() => buildFeed(bad), /plausibility watcher/);
    assert.equal(buildFeed(good).boards[0].rows.length, 20);
  }
  for (const content of [null, '{broken', JSON.stringify({ status: 'fehler' })]) {
    const v1Dir = tree({ a: cohort('A', 40) });
    const file = path.join(v1Dir, 'waechter', 'plausibilitaet.json');
    if (content === null) fs.renameSync(file, file + '.saved'); else fs.writeFileSync(file, content);
    assert.throws(() => build(options(v1Dir)));
    assert.equal(fs.existsSync(path.join(v1Dir, REL_FILE)), false);
  }
});

test('no data day: nothing is built or written', () => {
  const v1Dir = tree({ semis: cohort('D', 41) });
  assert.throws(() => build({ v1Dir, day: null, generatedAt: GEN }), /no valid data day/);
  assert.equal(fs.existsSync(path.join(v1Dir, REL_FILE)), false);
  const r = spawnSync(process.execPath, [script], { cwd: v1Dir, encoding: 'utf8', env: { ...process.env, RUN_DATE_UTC: '' } });
  assert.equal(r.error, undefined, 'Child process could not start: ' + r.error);
  assert.equal(r.status, 1, 'Expected application failure exit, not a launch failure');
  assert.match(r.stderr, /no valid data day/);
});

test('build writes exactly one new file; every other file of the tree keeps its bytes', () => {
  const watcher = { exportGeneratedAt: GEN, gekuerzt: {}, faelle: [] };
  const v1Dir = tree({ semis: cohort('S', 50), energy: cohort('E', 12) }, watcher);
  const list = dir => fs.readdirSync(dir, { recursive: true }).map(String).filter(f => fs.statSync(path.join(dir, f)).isFile()).sort();
  const before = Object.fromEntries(list(v1Dir).map(f => [f, sha(path.join(v1Dir, f))]));
  build(options(v1Dir));
  const after = Object.fromEntries(list(v1Dir).map(f => [f, sha(path.join(v1Dir, f))]));
  const added = Object.keys(after).filter(f => !(f in before));
  assert.deepEqual(added, [REL_FILE]);
  for (const [f, h] of Object.entries(before)) assert.equal(after[f], h, f);
  assert.deepEqual(check(options(v1Dir)), []);
  assert.match(check({ ...options(v1Dir), day: '2026-12-22' }).join(), /expected RUN_DATE_UTC/);
});

// Watcher made red on purpose, on test data only: every tamper must turn --check red.
// ---- W21: split boards (switch W21_SMALLCAP_SPLIT=1, off by default) ----
// Splits the board files of a tree the way write-findash-export.js does: own ranks per list, at most cap rows each.
// The boards are stamped 2 s before index.json, as on the published export of 19.12.2026.
function splitTree(v1Dir, id, cap = 100) {
  const full = JSON.parse(fs.readFileSync(path.join(v1Dir, 'full', id + '.json'), 'utf8'));
  const board = { branch: id, generated_at: new Date(Date.parse(GEN) - 2000).toISOString(), coverage: { generated_at: GEN }, smallcapSplit: { classes: ['micro', 'small'], belowUsd: 2e9 } };
  for (const track of ['profitable', 'unprofitable']) {
    const small = r => ['micro', 'small'].includes(r.mcapKlasse);
    const liste = rows => { let n = 0; return rows.slice(0, cap).map(r => ({ ticker: r.ticker, mcapKlasse: r.mcapKlasse, rank: r.rank === null ? null : ++n })); };
    board[track] = liste(full[track].filter(r => !small(r)));
    board[track + 'Smallcap'] = liste(full[track].filter(small));
  }
  fs.writeFileSync(path.join(v1Dir, id + '.json'), JSON.stringify(board));
  return board;
}
const mixed = prefix => cohort(prefix, 60).map((r, i) => ({ ...r, mcapKlasse: i % 4 < 2 ? 'small' : i % 4 === 2 ? 'mid' : null }));

test('W21 split boards: reference rank, list and reason come from the delivered lists; selection stays the same', () => {
  const rows = mixed('S');
  rows[4].rank = null; // S004: profitable, small, unranked
  const v1Dir = tree({ a: rows });
  const plain = build(options(v1Dir)).feed;
  assert.ok(!('smallcapSplit' in plain) && plain.boards[0].rows.every(r => Object.keys(r).join() === ROW_KEYS.join()));
  const board = splitTree(v1Dir, 'a', 4);
  const feed = build(options(v1Dir)).feed;
  assert.deepEqual(check(options(v1Dir)), []);
  assert.deepEqual(feed.boards[0].rows.map(r => r.ticker), plain.boards[0].rows.map(r => r.ticker));
  assert.deepEqual(feed.smallcapSplit, { classes: ['micro', 'small'], belowUsd: 2e9 });
  const by = Object.fromEntries(feed.boards[0].rows.map(r => [r.ticker, [r.hyperGrowthRang, r.hyperGrowthListe, r.hyperGrowthRangGrund]]));
  assert.deepEqual(by.S000, [1, 'smallcap', null]);
  assert.deepEqual(by.S002, [1, 'haupt', null], 'undivided rank was 2');
  assert.deepEqual(by.S003, [1, 'haupt', null], 'a row without a size class is on the main list');
  assert.deepEqual(by.S004, [null, 'smallcap', 'ohne-rang']);
  assert.deepEqual(by.S018, [null, 'haupt', 'nicht-ausgeliefert'], 'fifth main row behind the cap of 4');
  for (const r of feed.boards[0].rows) {
    assert.deepEqual(Object.keys(r), SPLIT_ROW_KEYS);
    const hit = board[r.track + (r.hyperGrowthListe === 'smallcap' ? 'Smallcap' : '')].find(x => x.ticker === r.ticker);
    assert.equal(r.hyperGrowthRang, hit ? hit.rank : null, r.ticker);
  }
});

test('W21 split boards, red-once: partly split, foreign run, wrong list, twice, switch on without a split', () => {
  const v1Dir = tree({ a: mixed('T'), b: mixed('U') });
  splitTree(v1Dir, 'a');
  assert.throws(() => build(options(v1Dir)), /only partly split \(1 of 2 boards\), b is not/);
  splitTree(v1Dir, 'b');
  assert.equal(build(options(v1Dir)).feed.boards.length, 2);
  const file = path.join(v1Dir, 'b.json'), good = fs.readFileSync(file, 'utf8');
  for (const [mutate, pattern] of [
    [b => { b.coverage.generated_at = '2026-12-18T09:00:00.000Z'; }, /another export run: b/],
    [b => { b.generated_at = new Date(Date.parse(GEN) + 1).toISOString(); }, /another export run: b/],
    [b => { delete b.generated_at; }, /another export run: b/],
    [b => { b.branch = 'a'; }, /another export run: b/],
    [b => { delete b.unprofitableSmallcap; }, /only partly split/],
    [b => { b.profitable.push(b.profitableSmallcap.shift()); }, /profitable is not the head of its size group/],
    [b => { b.profitable.push(b.profitableSmallcap[0]); }, /b: profitable is not the head of its size group/],
    [b => { b.profitable.shift(); }, /b: profitable is not the head of its size group/],
    [b => { b.profitableSmallcap = []; }, /b: profitableSmallcap is not the head of its size group/],
    [b => { delete b.profitable[0].rank; }, /has no valid rank field/],
  ]) {
    const b = JSON.parse(good); mutate(b);
    fs.writeFileSync(file, JSON.stringify(b));
    assert.throws(() => build(options(v1Dir)), pattern);
  }
  fs.writeFileSync(file, good);
  assert.deepEqual(check(options(v1Dir)), []);
  const feed = JSON.parse(fs.readFileSync(path.join(v1Dir, REL_FILE), 'utf8'));
  for (const mutate of [r => { r.hyperGrowthListe = 'x'; }, r => { r.hyperGrowthRang = null; }, r => { r.hyperGrowthRangGrund = 'ohne-rang'; }]) {
    const f = structuredClone(feed); mutate(f.boards[0].rows[0]);
    assert.match(validate(f, bytes(f)).join(), /hyperGrowthListe or hyperGrowthRangGrund/);
  }
  const off = tree({ a: mixed('V') });
  fs.writeFileSync(path.join(off, 'a.json'), '{broken');
  assert.equal(build(options(off)).feed.boards.length, 1, 'without a split the board file is not needed');
  fs.rmSync(path.join(off, 'a.json'));
  process.env.W21_SMALLCAP_SPLIT = '1';
  try { assert.throws(() => build(options(off)), /only partly split \(0 of 1 boards\)/); } finally { delete process.env.W21_SMALLCAP_SPLIT; }
  assert.ok(!('smallcapSplit' in build(options(off)).feed));
});

test('--check is red for every tampered file (sorted order, age, pair, size, note, labels, stale rebuild)', () => {
  const v1Dir = tree({ semis: cohort('T', 50), small: cohort('U', 10) });
  build(options(v1Dir));
  const file = path.join(v1Dir, REL_FILE);
  const good = fs.readFileSync(file, 'utf8');
  const tamper = (fn, pattern) => {
    const feed = JSON.parse(good);
    fn(feed);
    fs.writeFileSync(file, JSON.stringify(feed));
    const errs = check(options(v1Dir));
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
  assert.deepEqual(check(options(v1Dir)), []);
  fs.rmSync(file);
  assert.deepEqual(check(options(v1Dir)), ['file missing: ' + REL_FILE]);
});

test('workflow wiring: fail-soft step after the plausibility watcher and rule40, moves only the checked vergleich/ in, before the deploy', () => {
  const yml = fs.readFileSync(workflowFile, 'utf8');
  const at = name => { const i = yml.indexOf('- name: ' + name); assert.ok(i > 0, name); return i; };
  const step = at('Build and check Umsatzwachstum comparison list (additive, fail-soft)');
  assert.ok(at('Plausibility watcher (reporting only)') < step);
  assert.ok(at('Verify rule40 board (additive, fail-soft)') < step);
  assert.ok(step < at('Oeffentlicher-Baum-Waechter'));
  const body = yml.slice(step, yml.indexOf('- name:', step + 10));
  const out = ' --out="$RUNNER_TEMP/vergleich-pruefung" &&\n';
  assert.ok(body.replace(/\r/g, '').replace(/^ +/gm, '').includes(
    'timeout -k 5 110 node scripts/write-umsatz-vergleich-export.js' + out
    + 'timeout -k 5 110 node scripts/write-umsatz-vergleich-export.js --check' + out
    + 'mv -T "$RUNNER_TEMP/vergleich-pruefung/vergleich" outputs/findash-export/v1/vergleich\n}'), 'build and check outside v1/, then the rename as the last action');
  assert.equal((body.match(/^ +[^#\n]*findash-export/gm) || []).length, 1, 'v1/ is touched by the rename only');
  assert.doesNotMatch(body, /^ {8}(?:working-directory|shell|env):/m, 'paths are relative to the checkout');
  assert.match(yml, /cp -r \.\.\/outputs\/findash-export\/v1\/\. /, 'the deploy copies v1/ only');
  assert.doesNotMatch(yml.replace(/^\s*#.*$/gm, '').replace(body.replace(/^\s*#.*$/gm, ''), ''), /vergleich-pruefung/, 'no other step touches the check folder');
  assert.match(body, /^ {8}continue-on-error: true$/m);
  assert.doesNotMatch(body, /^ {8}if:/m, 'a condition could switch the list off unnoticed');
  const stepCap = Number(/^ {8}timeout-minutes: (\d+)$/m.exec(body)?.[1]);
  assert.ok(stepCap * 60 > 2 * (110 + 5), 'the step cap must sit behind both inner limits: ' + stepCap);
  assert.match(body, /\} \|\| echo "::warning::[^"]+"\r?\n/);
  assert.equal((yml.match(/write-umsatz-vergleich-export\.js/g) || []).length, 2, 'only this step runs the writer');
});

test('workflow step: only a checked list reaches v1/, whether build, check or the whole step hangs or fails', () => {
  const yml = fs.readFileSync(workflowFile, 'utf8').replace(/\r\n/g, '\n');
  const step = yml.indexOf('- name: Build and check Umsatzwachstum comparison list (additive, fail-soft)');
  const from = yml.indexOf('run: |\n', step) + 'run: |\n'.length;
  const lines = [];
  for (const line of yml.slice(from).split('\n')) { if (line.trim() && !line.startsWith('          ')) break; lines.push(line.slice(10)); }
  const block = lines.join('\n');
  assert.equal(block.split('timeout -k 5 110 ').length, 3);
  const short = block.replaceAll('timeout -k 5 110 ', 'timeout -k 1 5 ');
  // A stand-in for node writes the list below --out like the real writer, then hangs or fails in the named call; timeout and
  // mv are the real ones. "step": the whole step is killed during the check, as by its own cap, with no chance to clean up.
  for (const [mode, call] of [['hang', 'build'], ['hang', 'check'], ['fail', 'build'], ['fail', 'check'], ['step', 'check'], ['none', '']]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'umsatz-vergleich-'));
    const v1 = path.join(dir, 'outputs/findash-export/v1');
    fs.mkdirSync(path.join(dir, 'bin')); fs.mkdirSync(v1, { recursive: true });
    fs.writeFileSync(path.join(dir, 'bin', 'node'), [
      '#!/bin/bash',
      'call=build; out=missing',
      'for a in "$@"; do case "$a" in --check) call=check;; --out=*) out="${a#--out=}";; esac; done',
      'if [ "$call" = build ]; then mkdir -p "$out/vergleich"; echo "{}" > "$out/vergleich/umsatzwachstum.json"; fi',
      'if [ "$call" = "$BAD_CALL" ]; then if [ "$MODE" = fail ]; then exit 1; else exec sleep 20; fi; fi',
      'exit 0', '',
    ].join('\n'), { mode: 0o755 });
    const started = Date.now();
    const r = spawnSync(mode === 'step' ? 'timeout' : 'bash', [...(mode === 'step' ? ['-s', 'KILL', '4', 'bash'] : []), '-e', '-c', 'export PATH="$PWD/bin:$PATH"\n' + short],
      { cwd: dir, encoding: 'utf8', env: { ...process.env, MODE: mode, BAD_CALL: call, RUNNER_TEMP: 'runner-temp' }, stdio: mode === 'step' ? 'ignore' : 'pipe' });
    const label = mode + ' ' + call;
    if (mode === 'step') assert.ok(fs.existsSync(path.join(dir, 'runner-temp/vergleich-pruefung/vergleich/umsatzwachstum.json')), 'the kill came after the build, not before it');
    assert.equal(r.error, undefined, label);
    assert.equal(fs.existsSync(path.join(v1, 'vergleich')), mode === 'none', label + ': only a checked list reaches v1/');
    assert.deepEqual(fs.readdirSync(v1), mode === 'none' ? ['vergleich'] : [], label + ': nothing else either');
    if (mode === 'none') assert.deepEqual(fs.readdirSync(path.join(v1, 'vergleich')), ['umsatzwachstum.json']);
    if (mode !== 'step') {
      assert.equal(r.status, 0, label + ': the step never fails the job: ' + r.stderr);
      assert.ok(Date.now() - started < 18000, label + ': stopped by the inner limit');
      assert.equal(/::warning::/.test(r.stdout), mode !== 'none', label + ': warning');
    }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a killed step may still hold its folder on Windows */ }
  }
});

test('--out: list is written and checked outside the export, unknown arguments are refused', () => {
  const v1Dir = tree({ semis: cohort('S', 50) }), outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'umsatz-out-'));
  const before = fs.readdirSync(v1Dir, { recursive: true }).length;
  build({ ...options(v1Dir), outDir });
  assert.equal(fs.readdirSync(v1Dir, { recursive: true }).length, before, 'nothing is written into the export');
  assert.deepEqual(check({ ...options(v1Dir), outDir }), []);
  assert.deepEqual(check(options(v1Dir)), ['file missing: ' + REL_FILE], 'the check reads the same place');
  fs.writeFileSync(path.join(outDir, REL_FILE), '{');
  assert.match(check({ ...options(v1Dir), outDir }).join(), /does not parse/);
  // The command line hands the same folder to both actions; without --out both use the default.
  const calls = [], feed = { boards: [] };
  const api = { build: o => { calls.push(['build', o]); return { file: script, feed }; }, check: o => { calls.push(['check', o]); return []; } };
  assert.deepEqual([main(['--out=' + outDir], api), main(['--check', '--out=' + outDir], api), main([], api), main(['--check'], api)], [0, 0, 0, 0]);
  assert.deepEqual(calls, [['build', { outDir }], ['check', { outDir }], ['build', {}], ['check', {}]]);
  const bad = spawnSync(process.execPath, [script, '--check', '--out=' + outDir], { encoding: 'utf8', env: { ...process.env, RUN_DATE_UTC: DAY } });
  assert.equal(bad.status, 1); assert.match(bad.stderr, /does not parse/, 'the real command reads the file below --out');
  const r = spawnSync(process.execPath, [script, '--ot=x'], { encoding: 'utf8', env: { ...process.env, RUN_DATE_UTC: DAY } });
  assert.equal(r.status, 1); assert.match(r.stderr, /unknown argument --ot=x/);
});
