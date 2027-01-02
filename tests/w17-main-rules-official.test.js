'use strict';
// 28.12.2026: rules of main that were made for vendor figures (PR #307) and meet official figures once the switch W17_SWITCH is on.
// Each test runs with the switch on; the last one holds the places where the joint code carries a rule of main and one of the switch line in one spot.
process.env.RUN_DATE_UTC = '2026-12-26';
process.env.W17_OFFICIAL_ONLY = '1'; process.env.W17_OFFICIAL_AS_OF = '2026-12-26';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const store = require('../lib/price-history-store.js');
const { HIGH_CONTRADICTED } = require('../lib/high52-check.js');
const { build, ROW_KEYS } = require('../scripts/write-filter-universe.js');
const { officialProfitStreak } = require('../src/scoring/profit-streak.js');
const { shownGrowthHold } = require('../lib/shown-growth-hold.js');
const cases = require('../lib/financial-known-cases.js');
const { produceRankings } = require('../src/scoring/score.js');
const W = require('../scripts/write-findash-export.js');
const { firms } = require('./fixtures/high52-closes-20261226.json');

const AT = '2026-12-26T10:07:12.109Z', DAY = 864e5, temp = fs.mkdtempSync(path.join(os.tmpdir(), 'w17-main-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));

test('a contradicted 52-week high of a listing with its name only stays withheld, although the row carries no exchange rate', () => {
  const [snapshotsDir, namesDir, v1Dir] = ['snapshots', 'names', 'v1'].map((d) => path.join(temp, d)), tickers = ['MAHABANK.NS', '000858.SZ'];
  for (const d of [snapshotsDir, namesDir, path.join(v1Dir, 'full')]) fs.mkdirSync(d, { recursive: true });
  const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
  for (const t of tickers) write(path.join(namesDir, t + '.json'), { meta: { ticker: t, name: 'Firm ' + t, reportingCurrency: 'USD', asOf: AT, ...firms[t].meta },
    marketCap: { value: 1e9, regularMarketTime: AT }, price: { regularMarketPrice: firms[t].price, currencyUnit: 'USD' }, metrics: { fiftyTwoWeekHigh: { value: firms[t].high, asOf: firms[t].asOf } }, annual: {}, timeseries: {} });
  write(path.join(temp, 'watchlist.json'), tickers.map((ticker) => ({ ticker })));
  const header = { schema: 'findash-export/v1', generated_at: AT, generatedFromSnapshots: 0 };
  write(path.join(v1Dir, 'index.json'), { ...header, branches: ['energy'] });
  write(path.join(v1Dir, 'full', 'energy.json'), { ...header, profitable: [], unprofitable: [] });
  write(path.join(v1Dir, 'excluded.json'), { ...header, rows: [] });
  store.saveAll(temp, Object.fromEntries(tickers.map((t) => [t, Array.from({ length: firms[t].bars.length / 2 }, (_, i) => ({
    date: new Date(Date.parse(firms[t].first) + firms[t].bars[2 * i] * DAY).toISOString().slice(0, 10), close: firms[t].bars[2 * i + 1] }))])));
  const { feed } = build({ snapshotsDir, namesDir, v1Dir, watchlistFile: path.join(temp, 'watchlist.json'), athFile: path.join(temp, 'none.json'), pricesDir: temp });
  const rows = Object.fromEntries(feed.rows.map((r) => [r.t, r]));
  assert.equal(rows['MAHABANK.NS'].d52 ?? null, null); assert.ok(rows['MAHABANK.NS'].aus.includes(HIGH_CONTRADICTED));
  assert.ok(Number.isFinite(rows['000858.SZ'].d52), 'a right high stays'); assert.ok(!rows['000858.SZ'].aus.includes(HIGH_CONTRADICTED));
});

test('a missing year stops the profit streak of an official record, also where the fiscal year has no label', () => {
  const of = (ends, op = [4, 3, 2, 1]) => officialProfitStreak({ annual: { annualOpInc: op.map((value) => ({ value })), annualOpIncEnds: ends } });
  assert.deepEqual(of(['2026-06-30', '2025-06-30', '2023-06-30', '2022-06-30']), { jahre: 2, basis: 'opInc', tiefe: 2, mindestens: true, letzterVerlust: null });
  assert.equal(of(['2026-06-30', '2025-06-28', '2024-06-29', '2023-07-01']).jahre, 4, 'a year of 52 or 53 weeks is no gap');
  assert.deepEqual(of(['2025-12-31', '2024-12-31', '2023-12-31', '2022-12-31'], [4, 3, -2, 1]), { jahre: 2, basis: 'opInc', tiefe: 4, mindestens: false, letzterVerlust: 2023 });
});

test('the hold on growth from a revenue of zero names our reading, not the vendor', () => {
  const s = (metrics) => ({ meta: { ticker: 'ZERO' }, annual: { annualRev: [0, 100], annualRevEnds: ['2025-12-31', '2024-12-31'] }, timeseries: {}, metrics });
  for (const m of [{ revenueTTM: { value: 5e6 } }, { priceSales: { value: 3 } }]) {
    const hold = shownGrowthHold(s(m)); assert.equal(hold.rule, 'zero');
    for (const text of [hold.reason, hold.reasonWithR40]) { assert.doesNotMatch(text, /yahoo|anbieter|lieferant/i); assert.match(text, /weil die ausgelesenen Berichte für den verglichenen Zeitraum .* einen Umsatz von null zeigen, /); }
  }
});

test('both sides of a joint line act: the names of the hand table, the row of a ranking and the row of the overview', () => {
  for (const name of ['applyReviewHold', 'scopeBreakReason']) assert.equal(typeof cases[name], 'function', name);
  for (const key of ['zb', 'g3b', 'dyb']) assert.ok(ROW_KEYS.includes(key), 'the check of the filter refuses a row with the end of its periods: ' + key);
  const e = { ticker: 'BOTH', action: 'survival', overview: { value: null, runwayBasis: 'unproven' }, lamps: ['burning'], lampsUnjudged: ['shortRunway'],
    marketCapLowerBound: { value: 9 }, profitState: { annual: 'loss' } };
  const [row] = produceRankings([e]).survival;
  assert.deepEqual([row.lampsUnjudged, row.marketCapLowerBound, row.profitState], [e.lampsUnjudged, e.marketCapLowerBound, e.profitState]);
  const note = { margin: null, reason: 'x' }, out = W.mapOverviewRow({ ticker: 'BOTH', track: 'profitable', overviewCompanionNote: note, lamps: ['burning'], lampsUnjudged: ['shortRunway'] }, 0);
  assert.deepEqual([out.overviewCompanionNote, out.lampsUnjudged], [note, ['shortRunway']]);
});
