'use strict';
// Runs the real guard as a process on temporary feeds; the break-once inputs are test data, never a live file.
// The stale-price writer fixture below needs a fixed run day; the guard itself never reads it.
process.env.RUN_DATE_UTC = '2026-10-30';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULT_FLOORS } = require('../scripts/feed-fill-guard.js');
const { ROW_KEYS } = require('../scripts/write-filter-universe.js');
const { JOB_REIHENFOLGE } = require('../scripts/pipeline-status.js');

const root = path.resolve(__dirname, '..');
const JOB = 'feed-fill-waechter';
const { floors, erklaertMax, fcfAltMax, eingefrorenMax, hochAltMax } = JSON.parse(fs.readFileSync(DEFAULT_FLOORS, 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-fill-guard-'));
let floorsFiles = 0;
const floorsFile = (rotstellen, extra = {}) => {
  const file = path.join(tmp, `floors-${floorsFiles++}.json`);
  fs.writeFileSync(file, JSON.stringify({ floors, rotstellen, erklaertMax, fcfAltMax, eingefrorenMax, hochAltMax, ...extra }));
  return ['--floors', file];
};

// Without --floors the guard runs on the live floors WITHOUT the live red spots, so the floor checks below do not
// depend on the calendar; the red spots have their own cases further down.
function guard(feed, ...args) {
  const file = path.join(tmp, 'universum.json');
  fs.writeFileSync(file, typeof feed === 'string' ? feed : JSON.stringify(feed));
  const floorArgs = args.includes('--floors') ? [] : floorsFile({});
  return spawnSync(process.execPath, [path.join(root, 'scripts', 'feed-fill-guard.js'), '--feed', file, ...floorArgs, ...args], { encoding: 'utf8' });
}
const fullRow = i => Object.fromEntries(ROW_KEYS.map(key => [key, key === 't' ? 'T' + i : key === 'aus' ? [] : 1]));
const feedWith = (mutate = () => {}, generated_at = new Date().toISOString()) => {
  const rows = Array.from({ length: 1000 }, (_, i) => { const row = fullRow(i); mutate(row, i); return row; });
  return { generated_at, rows };
};

// Green on a full feed, also when every aus list is empty (an empty exclusion list is no gap).
const green = guard(feedWith());
assert.equal(green.status, 0, green.stdout + green.stderr);

// Break once: the state of 29.10.2026, d52 gone from a quarter of the rows.
const quarterGone = guard(feedWith((row, i) => { if (i < 260) delete row.d52; }));
assert.equal(quarterGone.status, 1, quarterGone.stdout);
assert.match(quarterGone.stdout, /::error::Das Feld d52 ist nur auf 74,0 %/);
assert.equal(quarterGone.stdout.split('\n').filter(line => line.startsWith('::error::')).length, 1, 'only the emptied field is named');

// Exactly at the floor is still green, one row below it is red: the comparison, not just the direction.
const justAtFloor = guard(feedWith((row, i) => { if (i < 53) delete row.d52; }));
assert.equal(justAtFloor.status, 0, justAtFloor.stdout);
const justBelow = guard(feedWith((row, i) => { if (i < 54) delete row.d52; }));
assert.equal(justBelow.status, 1, justBelow.stdout);

// A field the floors do not know, a feed without rows, an old feed and unreadable input are never green.
const unpinned = guard(feedWith(row => { row.neu = 1; }));
assert.equal(unpinned.status, 1);
assert.match(unpinned.stdout, /Das Feld neu steht im Filter-Feed/);
assert.equal(guard({ generated_at: new Date().toISOString(), rows: [] }).status, 1);
const stale = guard(feedWith(() => {}, new Date(Date.now() - 25 * 36e5).toISOString()));
assert.equal(stale.status, 1);
assert.match(stale.stdout, /älter als 24 Stunden/);
assert.equal(guard(feedWith(() => {}, 'kein Datum')).status, 1, 'an unparsable stamp is no proof of freshness');
assert.equal(guard('{ not json').status, 2);

// Red spots (Daylauf 16): a temporary floor with owner and expiry, relative to today's clock so no date ages into a red.
const { rotstelleFault, checkFill } = require('../scripts/feed-fill-guard.js');
const day = offset => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
const spot = (extra = {}) => ({ floor: floors.d52 - 10, seit: day(-1), bis: day(12), zustaendig: 'Test', grund: 'Testgrund.', ...extra });
// About 90 % filled: under the normal floor, over the temporary one.
const dropD52 = feedWith((row, i) => { if (i < 100) delete row.d52; });
assert.equal(guard(dropD52).status, 1, 'without a red spot the loss is red');
const active = guard(dropD52, ...floorsFile({ d52: spot() }));
assert.equal(active.status, 0, active.stdout);
assert.match(active.stdout, /::warning::Rotstelle bis .*zuständig Test: das Feld d52/);
assert.equal(guard(feedWith((row, i) => { if (i < 300) delete row.d52; }), ...floorsFile({ d52: spot() })).status, 1, 'below the temporary floor stays red');
const expired = guard(dropD52, ...floorsFile({ d52: spot({ seit: day(-14), bis: day(-1) }) }));
assert.equal(expired.status, 1);
assert.match(expired.stdout, /::error::Die Rotstelle für das Feld d52 ist am .* abgelaufen/);
assert.equal(guard(feedWith(), ...floorsFile({ d52: spot({ seit: day(-14), bis: day(-1) }) })).status, 1, 'an expired entry is red even when the field recovered');
for (const bad of [{ bis: day(13) }, { bis: day(20) }, { bis: day(-2) }, { floor: floors.d52 }, { seit: '2026-02-30' }, { zustaendig: ' ' }, { grund: undefined }]) {
  const result = guard(dropD52, ...floorsFile({ d52: spot(bad) }));
  assert.equal(result.status, 1, JSON.stringify(bad));
  assert.match(result.stdout, /Rotstelle für das Feld d52 ist ungültig/, JSON.stringify(bad));
}
assert.equal(guard(dropD52, ...floorsFile({ unbekannt: spot() })).status, 1, 'a red spot on a field without floor');
assert.equal(guard(dropD52, ...floorsFile([])).status, 2, 'rotstellen must be an object');
// The live red spots, each on its own first day (clock pinned, so their fixed bis never ages this test into a red).
const liveSpots = JSON.parse(fs.readFileSync(DEFAULT_FLOORS, 'utf8')).rotstellen || {};
for (const [field, entry] of Object.entries(liveSpots)) {
  const result = checkFill(feedWith(), floors, { now: Date.parse(entry.seit + 'T12:00:00Z'), maxAgeHours: Infinity, rotstellen: liveSpots });
  assert.deepEqual(result.problems, [], field);
  assert.equal(result.floors[field], entry.floor, field);
  assert.ok(result.notices.some(n => n.includes(`das Feld ${field} wird gegen`)), field);
  assert.ok(result.notices.some(n => n.includes(`Das Feld ${field} steht mit`)), 'a recovered field says its red spot can go: ' + field);
}
assert.ok(active.stdout.includes('(Rotstelle)'), 'the table marks a temporary floor');
// The live red spots are valid entries of at most 14 days on fields with a floor.
for (const [field, entry] of Object.entries(JSON.parse(fs.readFileSync(DEFAULT_FLOORS, 'utf8')).rotstellen || {})) {
  assert.equal(rotstelleFault(field, entry, floors), null, field);
}

// Explained values (Daylauf 16): a value the REAL filter writer withholds on a stale Yahoo quote carries a reason the
// guard knows. Fixture of tests/stale-price-filter-and-sibling.test.js: quote of 02.10., run day 30.10.
const G = require('../lib/market-cap-guard.js');
const W = require('../scripts/write-filter-universe.js');
const { explained } = require('../scripts/feed-fill-guard.js');
const staleFcfCode = W.fcfLeerGrund({ meta: { fcfMarginTTMReason: 'vendor-ttm-stale' }, metrics: {} });
assert.equal(staleFcfCode, 'fcf-alt', 'the real writer emits the exact stale-FCF code used by the guard');
const OLD = '2026-10-02T15:35:06.000Z', FRESH = '2026-10-30T08:00:00.000Z';
const priced = (stamp, ticker) => ({
  meta: { ticker, name: 'Company ' + ticker, sector: 'Technology', industry: 'Software', tradingCurrency: 'USD', reportingCurrency: 'USD',
    tradingCurrencyOriginal: 'USD', reportingCurrencyOriginal: 'USD', fxConverted: true, tradingFxRateApplied: 1, fxRateApplied: 1, asOf: FRESH },
  marketCap: { value: 1e12, asOf: FRESH, regularMarketTime: stamp },
  metrics: { pe: { value: 20 }, forwardPE: { value: 12 }, dividendYield: { value: 2 }, fiftyTwoWeekHigh: { value: 200 },
    priceSales: { value: 5 }, enterpriseToRevenue: { value: 6 }, revenueTTM: { value: 2e11 } },
  price: { regularMarketPrice: 100, currencyUnit: 'USD' }, annual: {}, timeseries: {},
});
const writerRows = W.buildUniverse({ snapshots: [G.prepareMarketCap(priced(OLD, 'OLD')), G.prepareMarketCap(priced(FRESH, 'NEW'))],
  excluded: new Map([['OLD', ['market-cap-missing']], ['NEW', ['market-cap-missing']]]),
  athEntries: { OLD: { ath: 200, athDate: '2025-01-02', lastClose: 100, lastDate: '2026-10-20' }, NEW: { ath: 200, athDate: '2025-01-02', lastClose: 100, lastDate: '2026-10-29' } },
  generatedAt: FRESH }).rows;
const heldRow = writerRows.find(r => r.t === 'OLD'), freshRow = writerRows.find(r => r.t === 'NEW');
for (const field of ['mc', 'ps', 'evs', 'pe', 'fpe', 'dy', 'd52', 'ath']) {
  assert.notEqual(freshRow[field], undefined, 'the fresh row shows ' + field);
  assert.equal(heldRow[field], undefined, 'the stale row withholds ' + field);
  assert.equal(explained(heldRow, field), true, 'the writer reason explains ' + field + ': ' + heldRow.aus.join(' | '));
  assert.equal(explained(freshRow, field), false, field);
}
// r40: a withheld market cap makes the row data-suspect (B5), and the writer takes r40 only from rows that are not.
const r40 = require('../scripts/write-rule40-export.js');
assert.equal(r40.datenSuspekt(G.prepareMarketCap(priced(OLD, 'OLD'))), true, 'stale row is data-suspect');
// It counts only beside the two r40 inputs, so a stale row that could never have had r40 stays a gap.
assert.equal(heldRow.g ?? heldRow.fcf, undefined, 'the fixture row has no r40 inputs');
assert.equal(explained(heldRow, 'r40'), false, 'without g and fcf');
assert.equal(explained({ ...heldRow, g: 12, fcf: 5 }, 'r40'), true);
assert.equal(explained({ ...heldRow, g: 12 }, 'r40'), false, 'without fcf');
// No other field is explained by these reasons, and a reason without the stale quote explains nothing.
for (const field of ['g', 'roe', 'gm', 'fcf', 'po', 'sc', 'b']) assert.equal(explained(heldRow, field), false, field);
assert.equal(explained({ aus: ['market-cap-missing', 'data-suspect'] }, 'mc'), false);
assert.equal(explained({ aus: ['P/E wird nicht gezeigt, die Kursmeldung von Yahoo vom 02.10.2026 ist zu alt.'] }, 'fpe'), false, 'P/E hint is not the forward P/E hint');
assert.equal(explained({ aus: ['Dividendenrendite wird nicht gezeigt, die Kursmeldung von Yahoo vom 02.10.2026 ist zu alt.'] }, 'dy'), true, 'stale quote explains the yield');
assert.equal(explained({ aus: ['Dividendenrendite wird nicht gezeigt, weil Yahoo für diese Aktie keine nennt. Ob die Firma eine Dividende zahlt, ist damit offen.'] }, 'dy'), false, 'a yield Yahoo does not name is a plain gap');
assert.equal(explained({}, 'mc'), false, 'a row without aus');
assert.equal(explained({ g: 12, aus: [staleFcfCode] }, 'r40'), true, 'stale FCF with growth explains empty r40');
assert.equal(explained({ aus: [staleFcfCode] }, 'r40'), false, 'stale FCF without growth does not explain r40');
assert.equal(explained({ g: 12, fcf: 5, aus: [staleFcfCode] }, 'r40'), false, 'fcf-alt needs an empty FCF margin');
assert.equal(explained({ g: 12, aus: ['not-' + staleFcfCode] }, 'r40'), false, 'only the exact writer code counts');
for (const field of Object.keys(floors).filter(field => field !== 'r40')) assert.equal(explained({ g: 12, aus: [staleFcfCode] }, field), false, 'fcf-alt cannot explain ' + field);
for (const sector of r40.SEKTOR_AUSSCHLUSS) assert.equal(explained({ s: sector, g: 12, aus: [staleFcfCode] }, 'r40'), false, 'sector excluded from r40: ' + sector);

// The guard on such rows: 1000 rows, the first n stale (mc and d52 withheld with the writer's reasons).
const staleAus = heldRow.aus;
const staleFeed = (n, withReason = true) => feedWith((row, i) => { if (i < n) { delete row.mc; delete row.d52; if (withReason) row.aus = staleAus; } });
const fcfAltFeed = n => feedWith((row, i) => { if (i < n) { delete row.r40; delete row.fcf; row.aus = [staleFcfCode]; } });
assert.ok(fcfAltMax >= 20, 'the case below hides 20 % of rows; a lower cap needs a new case');
const fcfAltRun = guard(fcfAltFeed(200));
assert.equal(fcfAltRun.status, 0, fcfAltRun.stdout);
assert.match(fcfAltRun.stdout, /^r40 .*100,0 %.*fcf-alt 20,0 % of all rows/m, 'r40 excludes only the explained rows');
const fcfAltMeasure = checkFill(fcfAltFeed(200), floors, { explainedMax: erklaertMax, fcfAltMax, maxAgeHours: Infinity });
assert.equal(fcfAltMeasure.fcfAltShares.r40, 20);
assert.equal(fcfAltMeasure.explainedShares.r40, 0);
const noGrowth = checkFill(feedWith((row, i) => { if (i < 200) { delete row.r40; delete row.g; row.aus = [staleFcfCode]; } }), floors,
  { explainedMax: erklaertMax, fcfAltMax, maxAgeHours: Infinity });
assert.equal(noGrowth.fcfAltShares.r40, 0, 'without growth no r40 row leaves the denominator');
assert.equal(noGrowth.shares.r40, 80, 'without growth the 200 empty r40 rows remain in the denominator');
const excludedSector = checkFill(feedWith((row, i) => { if (i < 100) { row.s = r40.SEKTOR_AUSSCHLUSS[0]; delete row.r40; delete row.fcf; row.aus = [staleFcfCode]; } }), floors,
  { explainedMax: erklaertMax, fcfAltMax, maxAgeHours: Infinity });
assert.equal(excludedSector.fcfAltShares.r40, 0, 'sector exclusion does not count as stale FCF');
assert.equal(excludedSector.shares.r40, 90, 'sector-excluded rows remain in the denominator');
const bothReasons = checkFill(feedWith((row, i) => { if (i < 100) { delete row.r40; delete row.fcf; row.aus = [...staleAus, staleFcfCode]; } }), floors,
  { explainedMax: erklaertMax, fcfAltMax, maxAgeHours: Infinity });
assert.equal(bothReasons.explainedShares.r40, 10, 'stale quote takes precedence when both reasons are present');
assert.equal(bothReasons.fcfAltShares.r40, 0, 'the same row is never counted twice');
assert.deepEqual(bothReasons.problems, []);
const bothOverQuoteCap = guard(feedWith((row, i) => { if (i < erklaertMax * 10 + 1) { delete row.r40; delete row.fcf; row.aus = [...staleAus, staleFcfCode]; } }));
assert.equal(bothOverQuoteCap.status, 1, 'the quote cap still fires for rows with both reasons');
assert.match(bothOverQuoteCap.stdout, /::error::Das Feld r40 ist auf 12,1 % der 1000 Zeilen wegen eines zu alten Kurses ausgeblendet/);
assert.ok(!bothOverQuoteCap.stdout.includes('weil der Free Cashflow veraltet ist'), 'both reasons do not use the fcf-alt cap');
const atFcfAltCap = Math.floor(fcfAltMax * 10);
assert.equal(guard(fcfAltFeed(atFcfAltCap)).status, 0, 'exactly at the fcf-alt cap');
const overFcfAltCap = guard(fcfAltFeed(atFcfAltCap + 1));
assert.equal(overFcfAltCap.status, 1, overFcfAltCap.stdout);
assert.match(overFcfAltCap.stdout, /::error::Das Feld r40 ist auf 20,1 % der 1000 Zeilen ausgeblendet, weil der Free Cashflow veraltet ist; erlaubt sind höchstens 20,0 %/);
assert.ok(!overFcfAltCap.stdout.includes('wegen eines zu alten Kurses'), 'fcf-alt does not use the quote cap');
const massR40Loss = guard(feedWith((row, i) => { if (i < 600) { delete row.r40; if (i < 100) { delete row.fcf; row.aus = [staleFcfCode]; } } }));
assert.equal(massR40Loss.status, 1, 'a real r40 loss on the other rows stays red');
assert.match(massR40Loss.stdout, /::error::Das Feld r40 ist nur auf 44,4 % der 900 Zeilen gefüllt/);
assert.ok(erklaertMax >= 10, 'the cases below hide 10 % of the rows; a lower cap needs new cases');
const explainedRun = guard(staleFeed(100));
assert.equal(explainedRun.status, 0, explainedRun.stdout);
assert.match(explainedRun.stdout, /^mc .*100,0 %.*explained 10,0 % of all rows/m, 'share among the rows that can show the field');
const unexplained = guard(staleFeed(100, false));
assert.equal(unexplained.status, 1, 'the same loss without a reason is red');
assert.match(unexplained.stdout, /::error::Das Feld mc ist nur auf 90,0 % der 1000 Zeilen gefüllt/);
// The cap: exactly erklaertMax percent is green, one row more is red, and so is a mass loss with reasons.
const atCap = Math.floor(erklaertMax * 10); // rows of 1000 at or under the cap
assert.equal(guard(staleFeed(atCap)).status, 0, 'exactly at the cap');
const overCap = guard(staleFeed(atCap + 1));
assert.equal(overCap.status, 1, overCap.stdout);
assert.match(overCap.stdout, /::error::Das Feld mc ist auf .* wegen eines zu alten Kurses ausgeblendet, erlaubt sind höchstens/);
const allStale = guard(staleFeed(1000));
assert.equal(allStale.status, 1, 'every row stale is never green');
assert.ok(!allStale.stdout.includes('der 0 Zeilen'), 'no floor sentence on a field no row can show: ' + allStale.stdout);
// A real loss on the other rows stays red beside the explained ones (100 explained, 60 more without reason: 840/900 = 93.3 %).
assert.equal(guard(feedWith((row, i) => { if (i < 160) { delete row.mc; if (i < 100) row.aus = staleAus; } })).status, 1);
// A reason beside a shown value explains nothing and moves nothing.
const shownBeside = checkFill(feedWith((row, i) => { if (i < 100) row.aus = staleAus; }), floors, { explainedMax: erklaertMax, maxAgeHours: Infinity });
assert.equal(shownBeside.explainedShares.mc, 0); assert.equal(shownBeside.shares.mc, 100);
// Fail-closed default: a caller without explainedMax allows none.
assert.ok(checkFill(staleFeed(1), floors, { maxAgeHours: Infinity }).problems.some(p => p.includes('erlaubt sind höchstens 0,0 %')));
assert.ok(checkFill(fcfAltFeed(1), floors, { explainedMax: erklaertMax, maxAgeHours: Infinity }).problems.some(p => p.includes('Free Cashflow veraltet ist; erlaubt sind höchstens 0,0 %')),
  'without fcfAltMax even one stale-FCF explanation is over the fail-closed cap');
for (const bad of [{ erklaertMax: undefined }, { erklaertMax: -1 }, { erklaertMax: 51 }, { erklaertMax: 100 }, { erklaertMax: '12' }]) {
  assert.equal(guard(feedWith(), ...floorsFile({}, bad)).status, 2, JSON.stringify(bad));
}
for (const bad of [{ fcfAltMax: undefined }, { fcfAltMax: -1 }, { fcfAltMax: 51 }, { fcfAltMax: '20' }]) {
  const result = guard(feedWith(), ...floorsFile({}, bad));
  assert.equal(result.status, 2, JSON.stringify(bad));
  assert.match(result.stderr, /fcfAltMax must be a percentage from 0 to 50/);
}

// S11 Stufe 4 (22.11.2026): a value the REAL writer withholds on a frozen OTC close leaves exactly the fields its reason names
// under the eingefrorenMax cap. TOKSF-like row: OTC line, quote 9.106 frozen since 29.09.2026 (39 store days).
const FC = require('../lib/frozen-close.js');
const otc = priced(FRESH, 'OTCF');
otc.meta.exchangeName = 'OTC Markets OTCPK';
// The ATH distance divides the store's own close, the frozen one, so it is withheld with the rest (review of PR #143).
const frozenAth = { ath: 200, athDate: '2025-01-02', lastClose: 100, lastDate: '2026-10-29' };
const [frozenRow] = W.buildUniverse({ snapshots: [otc], excluded: new Map([['OTCF', ['non-us']]]), athEntries: { OTCF: frozenAth },
  frozenCloses: new Map([['OTCF', { since: '2026-09-29', days: 39 }]]), generatedAt: FRESH }).rows;
const frozenNamed = ['mc', 'ps', 'evs', 'pe', 'fpe', 'dy', 'd52', 'ath'];
for (const field of frozenNamed) {
  assert.equal(frozenRow[field], undefined, 'the frozen row withholds ' + field);
  assert.equal(explained(frozenRow, field), true, field + ': ' + frozenRow.aus.join(' | '));
}
for (const field of ['g', 'roe', 'gm', 'fcf', 'po', 'r40']) assert.equal(explained(frozenRow, field), false, 'frozen cannot explain ' + field);
// A row whose only price value is the ATH distance: the reason names ath alone and explains only it.
const athOnly = priced(FRESH, 'OTCA'); athOnly.meta.exchangeName = 'OTC Markets OTCPK'; athOnly.marketCap = { value: null }; athOnly.metrics = {};
const athOnlyFeed = run => W.buildUniverse({ snapshots: [athOnly], excluded: new Map([['OTCA', ['non-us']]]), athEntries: { OTCA: frozenAth },
  frozenCloses: run ? new Map([['OTCA', { since: '2026-09-29', days: 39 }]]) : new Map(), generatedAt: FRESH }).rows[0];
assert.equal(athOnlyFeed(false).ath, -50, 'without a run the row shows ath');
const athOnlyRow = athOnlyFeed(true);
assert.equal(athOnlyRow.ath, undefined);
assert.equal(explained(athOnlyRow, 'ath'), true, athOnlyRow.aus.join(' | '));
assert.equal(explained(athOnlyRow, 'mc'), false, 'the reason names only ath');
assert.deepEqual(FC.frozenFields(athOnlyRow.aus.find(a => a.endsWith(FC.FROZEN_CLOSE_RETURN))), ['ath']);
// A row that never had dy: the reason does not name it, so an empty dy stays a gap.
const noYield = priced(FRESH, 'OTCN'); noYield.meta.exchangeName = 'OTC Markets OTCPK'; delete noYield.metrics.dividendYield;
const [noYieldRow] = W.buildUniverse({ snapshots: [noYield], excluded: new Map([['OTCN', ['non-us']]]),
  frozenCloses: new Map([['OTCN', { since: '2026-09-29', days: 39 }]]), generatedAt: FRESH }).rows;
assert.equal(explained(noYieldRow, 'dy'), false, 'a field the reason does not name is not explained');
assert.equal(explained(noYieldRow, 'mc'), true);
assert.deepEqual(FC.frozenFields(frozenRow.aus.find(a => a.endsWith(FC.FROZEN_CLOSE_RETURN))), frozenNamed);
// 30.12.2026: a 0 % distance to a high older than the price leaves the denominator of d52 under a cap of its own, not under the quote cap.
const { HIGH_OLDER } = require('../lib/high52-check.js');
const highOldFeed = n => feedWith((row, i) => { if (i < n) { delete row.d52; row.aus = [HIGH_OLDER]; } });
const highOldRun = guard(highOldFeed(80));
assert.equal(highOldRun.status, 0, highOldRun.stdout);
assert.match(highOldRun.stdout, /^d52 .*100,0 %/m);
assert.doesNotMatch(highOldRun.stdout, /^d52 .*explained/m);
const highOldOver = guard(highOldFeed(81));
assert.equal(highOldOver.status, 1);
assert.match(highOldOver.stdout, /::error::Das Feld d52 ist auf 8,1 % der 1000 Zeilen leer, weil das gespeicherte 52-Wochen-Hoch älter ist als der Kurs; erlaubt sind höchstens 8,0 %/);
const frozenAus = frozenRow.aus;
const frozenFeed = n => feedWith((row, i) => { if (i < n) { for (const k of frozenNamed) delete row[k]; row.peSt = 'unbekannt'; row.dySt = 'unbekannt'; row.aus = frozenAus; } });
assert.ok(eingefrorenMax >= 3, 'the cases below hide 3 % of the rows; a lower cap needs new cases');
const frozenRun = guard(frozenFeed(30));
assert.equal(frozenRun.status, 0, frozenRun.stdout);
assert.match(frozenRun.stdout, /^mc .*100,0 %.*frozen 3,0 % of all rows/m, 'frozen rows leave the denominator');
const frozenMeasure = checkFill(frozenFeed(30), floors, { explainedMax: erklaertMax, fcfAltMax, frozenMax: eingefrorenMax, maxAgeHours: Infinity });
assert.equal(frozenMeasure.frozenShares.mc, 3); assert.equal(frozenMeasure.explainedShares.mc, 0, 'frozen is not the quote cap');
const atFrozenCap = Math.floor(eingefrorenMax * 10);
assert.equal(guard(frozenFeed(atFrozenCap)).status, 0, 'exactly at the frozen cap');
const overFrozenCap = guard(frozenFeed(atFrozenCap + 1));
assert.equal(overFrozenCap.status, 1, overFrozenCap.stdout);
assert.match(overFrozenCap.stdout, /::error::Das Feld mc ist auf .* ausgeblendet, weil der Kurs einer OTC-Notierung seit Wochen unverändert ist; erlaubt sind höchstens/);
assert.ok(checkFill(frozenFeed(1), floors, { explainedMax: erklaertMax, fcfAltMax, maxAgeHours: Infinity }).problems.some(p => p.includes('seit Wochen unverändert ist; erlaubt sind höchstens 0,0 %')),
  'without frozenMax even one frozen row is over the fail-closed cap');
for (const bad of [{ eingefrorenMax: undefined }, { eingefrorenMax: -1 }, { eingefrorenMax: 51 }, { eingefrorenMax: '5' }]) {
  const result = guard(feedWith(), ...floorsFile({}, bad));
  assert.equal(result.status, 2, JSON.stringify(bad));
  assert.match(result.stderr, /eingefrorenMax must be a percentage from 0 to 50/);
}

// Break once on the guard source, compiled in memory (nothing written; the live file is hashed before and after).
const GUARD_FILE = path.join(root, 'scripts', 'feed-fill-guard.js');
const sha = () => crypto.createHash('sha256').update(fs.readFileSync(GUARD_FILE)).digest('hex');
const before = sha();
const broken = (anchor, replacement) => {
  const lines = fs.readFileSync(GUARD_FILE, 'utf8').split(/\r?\n/);
  assert.equal(lines.filter(l => l === anchor).length, 1, 'exact whole-line anchor: ' + anchor);
  const m = new Module(GUARD_FILE, module);
  m.filename = GUARD_FILE;
  m.paths = Module._nodeModulePaths(path.dirname(GUARD_FILE));
  m._compile(lines.map(l => (l === anchor ? replacement : l)).join('\n'), GUARD_FILE);
  return m.exports;
};
const reasonless = broken("  return staleQuote ? 'quote' : null;", "  return STALE_FIELDS.has(field) ? 'quote' : null;");
assert.deepEqual(reasonless.checkFill(feedWith((row, i) => { if (i < 100) delete row.mc; }), floors, { explainedMax: erklaertMax, maxAgeHours: Infinity }).problems, [], 'broken: a reasonless loss turns green');
const uncapped = broken('    if (explainedShares[field] > explainedMax) problems.push(`Das Feld ${field} ist auf ${percent(explainedShares[field])} der ${rows.length} Zeilen wegen eines zu alten Kurses ausgeblendet, erlaubt sind höchstens ${percent(explainedMax)}. So viele alte Kurse deuten auf eine Störung beim Kursabruf, nicht auf einzelne Zeilen.`);', '');
assert.ok(guard(staleFeed(500)).stdout.includes('erlaubt sind höchstens'), 'half the rows stale is red by the cap alone');
assert.deepEqual(uncapped.checkFill(staleFeed(500), floors, { explainedMax: erklaertMax, maxAgeHours: Infinity }).problems, [], 'broken: a mass loss turns green');
const uncappedFcfAlt = broken('    if (fcfAltShares[field] > fcfAltMax) problems.push(`Das Feld ${field} ist auf ${percent(fcfAltShares[field])} der ${rows.length} Zeilen ausgeblendet, weil der Free Cashflow veraltet ist; erlaubt sind höchstens ${percent(fcfAltMax)}. So viele veraltete Cashflows deuten auf eine Störung beim Abruf der Kapitalflussrechnung, nicht auf einzelne Zeilen.`);', '');
assert.deepEqual(uncappedFcfAlt.checkFill(fcfAltFeed(atFcfAltCap + 1), floors, { explainedMax: erklaertMax, fcfAltMax, maxAgeHours: Infinity }).problems, [], 'broken: a mass stale-FCF loss turns green without its cap');
const frozenBlind = broken("  if (aus.some(a => frozenFields(a).includes(field))) return 'frozen';", '');
assert.ok(frozenBlind.checkFill(frozenFeed(100), floors, { explainedMax: erklaertMax, fcfAltMax, frozenMax: eingefrorenMax, maxAgeHours: Infinity }).problems
  .some(p => p.includes('Das Feld mc ist nur auf 90,0 %')), 'broken: without the frozen explanation the same rows are a reasonless loss');
const uncappedFrozen = broken('    if (frozenShares[field] > frozenMax) problems.push(`Das Feld ${field} ist auf ${percent(frozenShares[field])} der ${rows.length} Zeilen ausgeblendet, weil der Kurs einer OTC-Notierung seit Wochen unverändert ist; erlaubt sind höchstens ${percent(frozenMax)}. So viele unveränderte Kurse deuten auf eine Störung im Kursspeicher, nicht auf einzelne Notierungen.`);', '');
assert.deepEqual(uncappedFrozen.checkFill(frozenFeed(500), floors, { explainedMax: erklaertMax, fcfAltMax, frozenMax: eingefrorenMax, maxAgeHours: Infinity }).problems, [], 'broken: a mass freeze turns green without its cap');
assert.equal(sha(), before, 'the live guard file is unchanged');

// Every field the writer can emit has a floor, so a new field is noticed in its pull request and not on its first day.
assert.deepEqual(ROW_KEYS.filter(key => !(key in floors)), []);

// W17: a feed of official figures is measured on the firms that have them, with floors of its own; the other listings do not count.
{
  const { officialPart } = require('../scripts/feed-fill-guard.js'), { NO_OFFICIAL } = require('../lib/official-only.js');
  const rule = JSON.parse(fs.readFileSync(DEFAULT_FLOORS, 'utf8')).amtlich, other = { t: 'SAP.DE', aus: [NO_OFFICIAL] };
  assert.deepEqual(Object.keys(rule.floors).sort(), Object.keys(floors).sort()); assert.ok(rule.minRows >= 1000);
  const full = Object.fromEntries(ROW_KEYS.map((k) => [k, 1])), feed = (n, more = {}) => ({ figuresSource: 'official', generated_at: new Date().toISOString(), rows: [...Array.from({ length: n }, () => ({ ...full, aus: [], ...more })), ...Array(9000).fill(other)] });
  const part = officialPart(feed(rule.minRows), rule); assert.equal(part.feed.rows.length, rule.minRows);
  assert.deepEqual(checkFill(part.feed, part.floors).problems, []);
  assert.ok(checkFill(officialPart(feed(rule.minRows, { mc: null }), rule).feed, rule.floors).problems.some((p) => p.includes('Das Feld mc ')));
  // No firm has a proven full value of the equity (28.12.2026), so an empty P/S is no fault of an official feed; in a feed of the vendor it still is one.
  assert.deepEqual(checkFill(officialPart(feed(rule.minRows, { ps: null }), rule).feed, rule.floors).problems, []); assert.ok(floors.ps > 90);
  const gaps = officialPart(feed(rule.minRows, { pe: null, aus: ['P/E wird nicht gezeigt, weil der Gewinn je Aktie nicht belegt ist.'] }), rule).feed;
  assert.deepEqual(checkFill(gaps, rule.floors).problems.map((p) => p.slice(0, 11)), ['Das Feld pe'], 'below its floor, but not as an old quote'); assert.equal(checkFill(gaps, rule.floors).explainedShares.pe, 0);
  // The command itself: 1,000 of 10,000 rows with figures pass as official ones and fail as a feed of the vendor.
  const file = path.join(require('os').tmpdir(), `fill-official-${process.pid}.json`);
  const main = () => require('child_process').spawnSync(process.execPath, [path.join(root, 'scripts/feed-fill-guard.js'), '--feed', file], { encoding: 'utf8' });
  try {
    fs.writeFileSync(file, JSON.stringify(feed(rule.minRows))); { const r = main(); assert.equal(r.status, 0, r.stdout + r.stderr); }
    fs.writeFileSync(file, JSON.stringify({ ...feed(rule.minRows), figuresSource: undefined })); assert.equal(main().status, 1);
    // A high older than its price (30.12.2026) is no gap in an official list either: 6 % of the firms pass although the floor of d52 is 94.9, 10 % break the cap of their own.
    const { HIGH_OLDER } = require('../lib/high52-check.js'), old = (every) => { const f = feed(rule.minRows); return { ...f, rows: f.rows.map((r, i) => (i < rule.minRows && i % every === 0 ? { ...r, d52: null, aus: [HIGH_OLDER] } : r)) }; };
    fs.writeFileSync(file, JSON.stringify(old(16))); { const r = main(); assert.equal(r.status, 0, r.stdout + r.stderr); }
    fs.writeFileSync(file, JSON.stringify(old(10))); { const r = main(); assert.equal(r.status, 1); assert.match(r.stdout + r.stderr, /Das Feld d52 .*52-Wochen-Hoch älter ist als der Kurs/); }
  } finally { fs.rmSync(file, { force: true }); }
  assert.throws(() => officialPart(feed(rule.minRows - 1), rule), /erwartet sind mindestens/); assert.throws(() => officialPart(feed(5000), undefined), /amtlich/);
}

// Wiring: visible in the status marker and blocking nothing.
const yml = fs.readFileSync(path.join(root, '.github', 'workflows', 'daily-pull.yml'), 'utf8').replace(/\r\n/g, '\n');
assert.ok(yml.includes(`\n  ${JOB}:\n    needs: scoring\n`), 'own job behind scoring');
assert.ok(new RegExp(`\\n {2}laufstatus:\\n {4}needs: \\[[^\\]]*\\b${JOB}\\b`).test(yml), 'in laufstatus.needs');
assert.ok(JOB_REIHENFOLGE.includes(JOB), 'in JOB_REIHENFOLGE');
assert.ok(JOB_REIHENFOLGE.indexOf('scoring') < JOB_REIHENFOLGE.indexOf(JOB), 'a data step is named before this guard');
const others = yml.split('\n').filter(line => /^ {4}needs:/.test(line) && line.includes(JOB));
assert.equal(others.length, 1, 'only laufstatus waits for this job: ' + others.join(' | '));

// The job reads the published file, and a run that publishes nothing never measures an older feed.
// Up to the next job, whichever it is: a job inserted in between once took this step away while the test stayed green (22.12.2026).
const job = yml.slice(yml.indexOf(`\n  ${JOB}:\n`) + 1).split(/\n {2}(?=[\w-]+:\n)/)[0];
const publishCheck = job.indexOf('if [ "$VEROEFFENTLICHEN" != "true" ]; then');
const fetchFeed = job.indexOf('/contents/outputs/findash-export/v1/filter/universum.json?ref=gh-pages"');
const runGuard = job.indexOf('node scripts/feed-fill-guard.js --feed "$RUNNER_TEMP/universum.json"');
assert.ok(publishCheck >= 0 && fetchFeed > publishCheck && runGuard > fetchFeed, 'publish check, then fetch, then guard');

console.log('ok feed-fill-guard');
