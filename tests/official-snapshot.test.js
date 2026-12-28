'use strict';

// Run standalone: node tests/official-snapshot.test.js (exit 0 green, 1 red).
// Guards of the loader lib/official-snapshot.js (W17 step s0a, part 2; plan 4.1, 4.3, 4.8).
// Fixtures (tests/fixtures/official-snapshot): raw.json holds two stored snapshots, the others hold cuts from the real output of
// the store branches of 2026-12-22. Those figures are NOT released: they show the shape, no test here says that they are right.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const { officialSnapshot, quartersOnOneBasis } = require('../lib/official-snapshot.js');
const { eachLeaf, fieldClassOf } = require('../lib/snapshot-field-classes.js');

const load = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'official-snapshot', name + '.json'), 'utf8'));
const RAW = load('raw'), STATEMENTS = load('statements'), PARTS = load('parts');
const copy = o => JSON.parse(JSON.stringify(o));
const change = (o, fn) => { const c = copy(o); fn(c); return c; };
const LISTING = { ticker: 'AIR', cik: '0000001750', source: 'SEC company_tickers_exchange.json', asOf: '2026-12-19' };
const FX = { rates: PARTS.usdPerUnit };
// A real record of lib/official-size.js (size branch, 862db1e4) plus the field `cik` it carries since 2cbc6c34, set by hand to the firm of the other parts.
const SIZE = { ...PARTS.size.full, cik: LISTING.cik };
// The sector record is a real one of another firm; its code is set to the one of the statement record.
const SECTOR = { ...PARTS.sector.mapped, sic: STATEMENTS.air.sic };
const FULL = { statements: STATEMENTS.air, fx: FX, size: SIZE, sector: SECTOR, dates: PARTS.dates.air, admission: PARTS.admission, listing: LISTING };

let failed = 0;
const check = (name, fn) => {
  try { fn(); console.log('ok   ' + name); } catch (err) { failed++; console.log('FAIL ' + name + '\n     ' + err.message); }
};
/** Leaves with their list positions: path -> value. An empty container is a leaf of its own. */
function leaves(node, at = '', out = new Map()) {
  if (node !== null && typeof node === 'object' && Object.keys(node).length) {
    for (const k of Object.keys(node)) leaves(node[k], Array.isArray(node) ? `${at}[${k}]` : at ? `${at}.${k}` : k, out);
  } else out.set(Array.isArray(node) ? at + '[]' : at, node);
  return out;
}
const classOf = p => fieldClassOf(p).class;
const freeze = o => { if (o !== null && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };
const REMOVED_BLOCK = 'belongs-to-removed-block';

const CASES = {
  'no official part': [RAW.AIR, {}], 'all parts': [RAW.AIR, FULL], 'converted firm': [RAW.AIR, { statements: STATEMENTS.cp, fx: FX }],
  'annual-only vendor snapshot': [RAW['MIN.AX'], { statements: STATEMENTS.cabot }], 'store without figures': [RAW.AIR, { statements: STATEMENTS.foreign, fx: FX }],
};
for (const [name, [raw, official]] of Object.entries(CASES)) check(`every company path has a label or a reason, never both: ${name}`, () => {
  const { snapshot, sources, empty } = officialSnapshot(raw, official), result = leaves(snapshot);
  for (const p of Object.keys(sources)) assert.ok(!(p in empty), p + ' has a label and a reason');
  for (const [p, v] of result) {
    if (classOf(p) !== 'company') continue;
    if (v === null || (typeof v === 'object')) assert.ok(empty[p], p + ' is empty without a reason');
    else assert.ok(sources[p], p + ' is filled without a label');
  }
  for (const p of Object.keys(sources)) assert.ok(result.has(p) && result.get(p) !== null, p + ' has a label but no value');
  for (const p of leaves(raw).keys()) {
    if (classOf(p) === 'company') assert.ok(sources[p] || empty[p], p + ' vanished without a word');
    else assert.ok(result.has(p) || empty[p] === REMOVED_BLOCK, p + ' (no company field) vanished without a word');
  }
  for (const [p, why] of Object.entries(empty)) assert.ok(typeof why === 'string' && /^[a-z].*[^:]$/.test(why) && !why.includes('undefined'), p + ': ' + why);
});

check('market, estimate and technical fields pass through unchanged, the three time gates among them', () => {
  for (const raw of Object.values(RAW)) for (const official of [{}, FULL]) {
    const { snapshot, empty } = officialSnapshot(raw, official), result = leaves(snapshot);
    let same = 0;
    for (const [p, v] of leaves(raw)) if (classOf(p) !== 'company' && empty[p] !== REMOVED_BLOCK && !(p === 'marketCap.asOf' && official.size)) { assert.deepEqual(result.get(p), v, p); same++; }
    assert.ok(same > 20, 'only ' + same + ' fields compared');
    // meta.fetchedAt and meta.asOf decide about age, marketCap.asOf about the price day: the loader does not move them.
    assert.equal(snapshot.meta.fetchedAt, raw.meta.fetchedAt);
    assert.equal(snapshot.meta.asOf, raw.meta.asOf);
    if (!official.size) assert.equal(snapshot.marketCap.asOf, raw.marketCap.asOf);
    assert.ok(raw.meta.fetchedAt && raw.meta.asOf && raw.marketCap.asOf);
  }
});
check('the input is never written to, and the result shares no object with it', () => {
  const raw = freeze(copy(RAW.AIR)), official = freeze(copy(FULL)), before = JSON.stringify([raw, official]);
  const { snapshot } = officialSnapshot(raw, official);
  assert.equal(JSON.stringify([raw, official]), before);
  const seen = new Set(), walk = (o, fn) => { if (o !== null && typeof o === 'object') { fn(o); Object.values(o).forEach(x => walk(x, fn)); } };
  walk(raw, o => seen.add(o)); walk(official, o => seen.add(o));
  walk(snapshot, o => assert.ok(!seen.has(o), 'shared object ' + JSON.stringify(o).slice(0, 80)));
});
check('no vendor company value has any effect: other values give the same result', () => {
  // The presence of a vendor figure has no effect either: its fetch time goes with it.
  const bare = change(RAW.AIR, r => { r.metrics.pe = null; r.metrics.ebitda = null; delete r._ftsPartial; }), had = change(RAW.AIR, r => { r._ftsPartial = true; });
  assert.ok(RAW.AIR.metrics.pe && RAW.AIR.metrics.ebitda);
  assert.deepEqual(officialSnapshot(bare, FULL).snapshot, officialSnapshot(had, FULL).snapshot);
  const poison = (node, at = '') => {
    if (node !== null && typeof node === 'object' && Object.keys(node).length) { for (const k of Object.keys(node)) { const p = Array.isArray(node) ? `${at}[${k}]` : at ? `${at}.${k}` : k; if (node[k] !== null && typeof node[k] === 'object' && Object.keys(node[k]).length) poison(node[k], p); else if (classOf(Array.isArray(node[k]) ? p + '[]' : p) === 'company') node[k] = typeof node[k] === 'number' ? -987654321 : 'poison'; } }
    return node;
  };
  for (const raw of Object.values(RAW)) for (const official of [{}, FULL]) {
    const poisoned = poison(copy(raw));
    assert.notDeepEqual(poisoned, raw);
    const result = officialSnapshot(poisoned, official);
    assert.deepEqual(result.snapshot, officialSnapshot(raw, official).snapshot);
    assert.ok(!JSON.stringify(result).includes('poison') && !JSON.stringify(result).includes('987654321'));
  }
});

check('a missing part leaves its fields empty with store-not-given and never throws', () => {
  const { snapshot, empty, sources } = officialSnapshot(RAW.AIR);
  assert.deepEqual(sources, {});
  for (const p of ['annual.annualRev[]', 'timeseries.revenueQ[]', 'metrics.revenueTTM.value', 'metrics.grossMargin.value', 'meta.mostRecentQuarter', 'meta.reportingCurrency', 'marketCap.value', 'meta.sector',
    'meta.industry', 'meta.filingDate', 'meta.ticker', 'identifier.value', 'meta.fundamentalsIncomplete']) assert.equal(empty[p], 'store-not-given', p);
  assert.deepEqual([snapshot.annual.annualRev, snapshot.timeseries.revenueQ, snapshot.meta.ticker, snapshot.marketCap.value], [[], [], null, null]);
  for (const part of Object.keys(FULL)) for (const bad of [undefined, null, 7, [], {}]) officialSnapshot(RAW.AIR, { ...FULL, [part]: bad });
  assert.throws(() => officialSnapshot(null, {}), /raw must be/);
});
check('statement figures come from the store, each with source, filing number, concept, period and unit', () => {
  const { snapshot, sources } = officialSnapshot(RAW.AIR, FULL), s = STATEMENTS.air;
  assert.deepEqual(snapshot.timeseries.revenueQ, s.quarters.map(q => ({ value: q.revenue.value })));
  assert.deepEqual(snapshot.timeseries.revenueQEnds, s.quarters.map(q => q.revenue.end));
  assert.deepEqual(snapshot.annual.annualRev, s.years.map(y => ({ value: y.revenue.value })));
  assert.deepEqual(snapshot.annual.annualCapex, s.years.map(y => -y.capex.value));
  assert.equal(snapshot.annual.annualBalance[0].totalAssets, s.balance[0].assets.value);
  assert.equal(snapshot.metrics.revenueTTM.value, s.derived.ttm.revenue.value);
  assert.equal(snapshot.meta.mostRecentQuarter, s.newest.end + 'T00:00:00.000Z');
  // As pull-yahoo.js _convertSnapshotToUSD writes it for a firm that files in dollars; readers divide by the rate.
  assert.deepEqual([snapshot.meta.fxConverted, snapshot.meta.fxRateApplied, snapshot.meta.reportingCurrency, snapshot.meta.reportingCurrencyOriginal], [true, 1, 'USD', 'USD']);
  const { nativeIdentitaet } = require('../scripts/watch-annual-spikes.js');
  assert.deepEqual(nativeIdentitaet(snapshot, 'annualRev', 1), { periode: s.years[1].revenue.end, waehrung: 'USD', werte: s.years.slice(0, 3).map(y => y.revenue.value) });
  const { accn, concept, start, end, unit } = s.quarters[0].revenue;
  assert.deepEqual((({ accns, concepts, start, end, unit }) => ({ accns, concepts, start, end, unit }))(sources['timeseries.revenueQ[0].value']), { accns: [accn], concepts: [concept], start, end, unit });
  assert.deepEqual([...sources['metrics.revenueTTM.value'].accns].sort(), [...new Set(s.quarters.slice(0, 4).map(q => q.revenue.accn))].sort());
  assert.deepEqual([snapshot.meta.ticker, snapshot.identifier.value, snapshot.meta.filingDate, snapshot.meta.sector], ['AIR', 'TICKER:AIR', PARTS.dates.air.periods[0].regulatoryFilingDate.date, 'Technology']);
  for (const [p, l] of Object.entries(sources)) assert.ok(l.source && l.unit && Array.isArray(l.accns) && l.concepts.length, p);
});

const at = (official, p) => { const r = officialSnapshot(RAW.AIR, official); return [leaves(r.snapshot).get(p) ?? null, r.empty[p]]; };
check('a quarter the store left empty stays empty with its reason, even when the store names a difference beside it', () => {
  const i = STATEMENTS.cabot.quarters.findIndex(q => q.netIncome.value === null && Number.isFinite(q.netIncome.derived)), cell = STATEMENTS.cabot.quarters[i].netIncome;
  const { snapshot, empty } = officialSnapshot(RAW.AIR, { statements: STATEMENTS.cabot });
  assert.equal(snapshot.timeseries.netIncomeQ[i], null);
  assert.equal(empty[`timeseries.netIncomeQ[${i}]`], 'statements:' + cell.reason);
  assert.ok(!JSON.stringify(snapshot).includes(String(cell.derived)));
  assert.equal(snapshot.timeseries.revenueQ.length, STATEMENTS.cabot.quarters.length, 'the other lines of that quarter stay');
});
check('a record without a label part is refused and named', () => {
  for (const [part, value] of [['accn', undefined], ['accn', 'x'], ['concept', ''], ['form', undefined], ['start', null], ['end', '2026'], ['unit', undefined]]) {
    const bad = change(STATEMENTS.air, s => { s.quarters[1].grossProfit[part] = value; });
    const [v, why] = at({ statements: bad }, 'timeseries.grossProfitQ[1]');
    assert.equal(v, null);
    assert.ok(why.startsWith('refused:label-incomplete:') && why.includes(part), part + ': ' + why);
  }
  assert.deepEqual(at({ statements: change(STATEMENTS.air, s => { s.quarters[1].grossProfit.value = '12'; }) }, 'timeseries.grossProfitQ[1]'), [null, 'refused:value-is-no-number']);
  assert.deepEqual(at({ statements: change(STATEMENTS.air, s => { s.quarters[1].grossProfit.start = '2025-09-01'; }) }, 'timeseries.grossProfitQ[1]'), [null, 'refused:period-length']);
  assert.deepEqual(at({ statements: change(STATEMENTS.air, s => { delete s.newest.accn; }) }, 'meta.mostRecentQuarter'), [null, 'refused:label-incomplete:accn']);
});
check('a calculated figure is taken only when it follows from labelled figures of the same record', () => {
  const why = (fn, p) => at({ statements: change(STATEMENTS.air, fn) }, p);
  assert.deepEqual(why(s => { s.derived.ttm.revenue.value += 1; }, 'metrics.revenueTTM.value'), [null, 'refused:does-not-follow-from-its-parts']);
  assert.deepEqual(why(s => { s.derived.margins.gross.value += 1; }, 'metrics.grossMargin.value'), [null, 'refused:does-not-follow-from-its-parts']);
  assert.deepEqual(why(s => { s.derived.growthYoY.value += 1; }, 'metrics.revenueGrowthYoY.value'), [null, 'refused:does-not-follow-from-its-parts']);
  assert.deepEqual(why(s => { delete s.quarters[2].revenue.accn; }, 'metrics.revenueTTM.value'), [null, 'refused:a-quarter-behind-it-has-no-label']);
  assert.deepEqual(why(s => { s.derived.ttm.revenue.derivation = 'guess'; }, 'metrics.revenueTTM.value'), [null, 'refused:unknown-derivation']);
});
check('a group is official or empty, never mixed', () => {
  const { snapshot, empty } = officialSnapshot(RAW.AIR, { statements: change(STATEMENTS.air, s => { s.quarters[3].operatingIncome.unit = 'CAD'; }) });
  for (const f of ['revenueQ', 'grossProfitQ', 'opIncQ', 'netIncomeQ']) assert.ok(snapshot.timeseries[f].every(x => x === null) && empty[`timeseries.${f}[0]`] === 'group-mixed:quarters', f);
  for (const m of ['revenueTTM', 'revenueGrowthYoY', 'grossMargin', 'operatingMargin', 'fcfMarginTTM']) assert.deepEqual([snapshot.metrics[m].value, empty[`metrics.${m}.value`]], [null, 'group-mixed:quarters'], m);
  assert.ok(snapshot.annual.annualRev[0].value > 0 && snapshot.annual.annualBalance[0].totalAssets > 0, 'the other groups stay');
  const flows = officialSnapshot(RAW.AIR, { statements: change(STATEMENTS.air, s => { s.years[0].capex.unit = 'CAD'; }) });
  assert.deepEqual([flows.snapshot.metrics.fcfMarginTTM.value, flows.empty['metrics.fcfMarginTTM.value']], [null, 'group-mixed:cashFlows']);
  assert.ok(flows.snapshot.annual.annualOCF.every(x => x === null) && flows.snapshot.metrics.grossMargin.value !== null);
});
check('a gap ends a series, so an older period never moves forward', () => {
  const { snapshot } = officialSnapshot(RAW.AIR, { statements: change(STATEMENTS.air, s => { s.quarters.splice(2, 1); }) });
  assert.equal(snapshot.timeseries.revenueQ.length, 2);
  assert.equal(snapshot.metrics.revenueTTM.value, null);
});

check('each fiscal year gets the balance sheet of its own year-end, and none when that one is missing', () => {
  const s = STATEMENTS.air, { snapshot } = officialSnapshot(RAW.AIR, { statements: s }), own = y => s.balance.find(b => b.yearEnd && b.end === y.end);
  assert.ok(s.years.length > 2 && new Set(s.years.map(y => own(y).assets.value)).size === s.years.length);
  assert.deepEqual(snapshot.annual.annualBalance.map(b => b.totalAssets), s.years.map(y => own(y).assets.value));
  assert.deepEqual(snapshot.annual.annualBalanceEnds, s.years.map(y => y.end));
  const gone = officialSnapshot(RAW.AIR, { statements: change(s, c => { c.balance = c.balance.filter(b => b.end !== s.years[1].end); }) });
  assert.deepEqual([gone.snapshot.annual.annualBalance[1].totalAssets, gone.empty['annual.annualBalance[1].totalAssets']], [null, 'statements:no-balance-for-this-year-end']);
  assert.equal(gone.snapshot.annual.annualBalance[2].totalAssets, own(s.years[2]).assets.value);
});
const moved = (day, by) => new Date(Date.parse(day) + by * 86400000).toISOString().slice(0, 10);
check('quarters that do not start at the newest report are refused as a whole; the years stay', () => {
  for (const [by, why] of [[91, 'refused:newest-period-has-no-quarter'], [-91, 'refused:rows-newer-than-the-newest-report']]) {
    const { snapshot, empty } = officialSnapshot(RAW.AIR, { statements: change(STATEMENTS.air, s => { s.newest.end = moved(s.newest.end, by); }) });
    assert.deepEqual([snapshot.timeseries.revenueQ, snapshot.timeseries.revenueQEnds, snapshot.metrics.revenueTTM.value, snapshot.metrics.grossMargin.value], [[], [], null, null]);
    for (const p of ['timeseries.revenueQ[]', 'timeseries.revenueQEnds[]', 'meta.statementPeriods.revenueQ[]', 'metrics.revenueTTM.value', 'metrics.grossMargin.value']) assert.equal(empty[p], why, p);
    if (by > 0) assert.ok(snapshot.annual.annualRev[0].value > 0);
  }
});
check('the sum of four quarters needs quarters that adjoin', () => {
  const p = 'metrics.revenueTTM.value', shift = by => change(STATEMENTS.air, s => { const q = s.quarters[1]; q.end = moved(q.end, by); for (const c of Object.values(q)) if (c && c.end) c.end = moved(c.end, by); });
  assert.deepEqual(at({ statements: shift(-10) }, p), [null, 'refused:quarters-do-not-adjoin'], 'a hole of ten days');
  assert.deepEqual(at({ statements: shift(5) }, p), [null, 'refused:quarters-do-not-adjoin'], 'an overlap');
});
check('rows out of order or named twice are refused, not sorted', () => {
  const why = 'refused:rows-not-from-new-to-old', of = fn => officialSnapshot(RAW.AIR, { statements: change(STATEMENTS.air, fn) });
  let r = of(s => { [s.quarters[1], s.quarters[2]] = [s.quarters[2], s.quarters[1]]; });
  assert.deepEqual([r.snapshot.timeseries.revenueQ, r.empty['timeseries.revenueQ[]'], r.empty['metrics.revenueTTM.value']], [[], why, why]);
  r = of(s => { s.years.reverse(); });
  assert.deepEqual([r.snapshot.annual.annualRev, r.empty['annual.annualRev[]'], r.snapshot.annual.annualBalance, r.empty['annual.annualBalance[]']], [[], why, [], why]);
  assert.ok(r.snapshot.timeseries.revenueQ.length > 0);
  r = of(s => { s.balance.splice(1, 0, copy(s.balance[1])); });
  assert.deepEqual([r.snapshot.annual.annualBalance[0].totalAssets, r.empty['annual.annualBalance[0].totalAssets'], r.empty['annual.annualBalanceEnds[0]']], [null, why, why]);
  assert.equal(of(s => { delete s.quarters[2].end; }).empty['timeseries.revenueQ[]'], 'refused:label-incomplete:row-end');
});
check('a figure of another period than its row is refused', () => {
  const why = 'refused:period-differs-from-its-row', far = c => { if (c.start) c.start = moved(c.start, -20); c.end = moved(c.end, -20); };
  const b = STATEMENTS.air.balance.findIndex(r => r.yearEnd);
  assert.deepEqual(at({ statements: change(STATEMENTS.air, s => far(s.quarters[1].grossProfit)) }, 'timeseries.grossProfitQ[1]'), [null, why]);
  assert.deepEqual(at({ statements: change(STATEMENTS.air, s => far(s.quarters[1].revenue)) }, 'metrics.revenueTTM.value'), [null, why]);
  assert.deepEqual(at({ statements: change(STATEMENTS.air, s => far(s.years[1].revenue)) }, 'annual.annualRev[1]'), [null, why]);
  assert.deepEqual(at({ statements: change(STATEMENTS.air, s => far(s.balance[b].assets)) }, 'annual.annualBalance[0].totalAssets'), [null, why]);
});
check('twelve months taken from a printed year have the currency of the statement and stand in its year row', () => {
  // The newest report is made the annual one: then the twelve months are the printed year.
  const year = change(STATEMENTS.air, s => { const y = s.years[0]; s.quarters.splice(0, s.quarters.findIndex(q => q.end === y.end)); Object.assign(s.newest, { end: y.end, form: '10-K' }); s.derived.ttm.revenue = { ...copy(y.revenue), derivation: 'printed-year' }; });
  const of = fn => at({ statements: change(year, fn) }, 'metrics.revenueTTM.value');
  assert.deepEqual(of(() => {}), [STATEMENTS.air.years[0].revenue.value, undefined]);
  for (const unit of ['CAD', 'shares', '%']) assert.deepEqual(of(s => { s.derived.ttm.revenue.unit = unit; }), [null, 'refused:unit-is-not-the-one-of-the-statement'], unit);
  assert.deepEqual(of(s => { s.derived.ttm.revenue.value *= 1000; }), [null, 'refused:differs-from-its-year-row']);
  assert.deepEqual(of(s => { s.years[0].revenue.unit = 'CAD'; }), [null, 'refused:differs-from-its-year-row']);
  assert.deepEqual(at({ statements: change(STATEMENTS.air, s => { s.derived.margins.gross.unit = 'USD'; }) }, 'metrics.grossMargin.value'), [null, 'refused:unit-is-not-the-one-of-the-statement']);
});

// The newest report is made the annual one: twelve months and margins then come from the printed year.
const ANNUAL = change(STATEMENTS.air, s => {
  const y = s.years[0], ratio = l => ({ value: y[l].value / y.revenue.value * 100, start: y.revenue.start, end: y.revenue.end, unit: '%', derivation: 'ratio' });
  s.quarters.splice(0, s.quarters.findIndex(q => q.end === y.end));
  Object.assign(s.newest, { end: y.end, form: '10-K' });
  for (const l of ['revenue', 'grossProfit', 'operatingIncome', 'depreciationAmortization']) s.derived.ttm[l] = { ...copy(y[l]), derivation: 'printed-year' };
  s.derived.ttm.ebitda = { ...s.derived.ttm.ebitda, reason: undefined, value: y.operatingIncome.value + y.depreciationAmortization.value, start: y.revenue.start, end: y.end, unit: 'USD', derivation: 'operating-income-plus-depreciation' };
  s.derived.margins.gross = ratio('grossProfit'); s.derived.margins.operating = ratio('operatingIncome');
});
const FROM_YEAR = ['revenueTTM', 'grossMargin', 'operatingMargin', 'ebitda'];
check('refused years feed no figure: twelve months, margins and EBITDA from a printed year fall for the same reason', () => {
  const whole = officialSnapshot(RAW.AIR, { statements: ANNUAL });
  for (const m of FROM_YEAR) assert.ok(whole.snapshot.metrics[m].value > 0, m);
  assert.equal(whole.snapshot.annual.annualRevEnds[0], ANNUAL.newest.end);
  for (const [fn, why] of [
    [s => { s.years.reverse(); }, 'refused:rows-not-from-new-to-old'],
    [s => { s.years.splice(1, 0, copy(s.years[0])); }, 'refused:rows-not-from-new-to-old'],
    [s => { delete s.years[1].end; }, 'refused:label-incomplete:row-end'],
    [s => { s.years[1].netIncome.unit = 'CAD'; }, 'group-mixed:years'],
  ]) {
    const { snapshot, empty } = officialSnapshot(RAW.AIR, { statements: change(ANNUAL, fn) });
    assert.ok(snapshot.annual.annualRev.every(v => v === null) && (empty['annual.annualRev[]'] || empty['annual.annualRev[0]']) === why, why);
    for (const m of FROM_YEAR) assert.deepEqual([snapshot.metrics[m].value, empty[`metrics.${m}.value`]], [null, why], m);
    assert.ok(snapshot.timeseries.revenueQ[0].value > 0, 'the quarters stay');
  }
});
check('a year that ended without a row of its own is refused; the year before never takes its place', () => {
  const why = 'refused:newest-year-has-no-row', of = (base, fn) => { const r = officialSnapshot(RAW.AIR, { statements: change(base, fn) }); return [r.snapshot.annual.annualRev.length, r.snapshot.annual.annualBalance.length, r.empty['annual.annualRev[]'], r.empty['annual.annualBalance[]']]; };
  const gone = [0, 0, why, why], stay = n => [n, n, undefined, undefined];
  assert.deepEqual(of(ANNUAL, s => { s.years.shift(); }), gone, 'form and balance sheet name the year end');
  assert.deepEqual(of(ANNUAL, s => { s.years.shift(); s.balance.forEach(b => { b.yearEnd = false; }); }), gone, 'the form alone');
  assert.deepEqual(of(ANNUAL, s => { s.years.shift(); s.newest.form = '10-Q'; }), gone, 'the balance sheet alone');
  assert.deepEqual(of(ANNUAL, s => { s.years = []; }), gone, 'no year at all');
  assert.deepEqual(of(STATEMENTS.air, s => { s.years.shift(); }), gone, 'the year ended before the newest quarter');
  assert.equal(at({ statements: change(ANNUAL, s => { s.years.shift(); }) }, 'metrics.revenueTTM.value')[1], why);
  const noSheet = officialSnapshot(RAW.AIR, { statements: change(ANNUAL, s => { s.balance = s.balance.filter(b => b.end !== s.newest.end); }) });
  assert.deepEqual([noSheet.empty['annual.annualBalance[0].totalAssets'], noSheet.snapshot.annual.annualBalance[1].totalAssets > 0], ['statements:no-balance-for-this-year-end', true], 'a missing balance sheet is a gap of its own year only');
  assert.deepEqual(of(STATEMENTS.air, () => {}), stay(STATEMENTS.air.years.length), 'a quarterly report after the year end');
  assert.deepEqual(of(STATEMENTS.air, s => { s.years = []; s.balance = s.balance.filter(b => !b.yearEnd); }).slice(0, 3), [0, 0, 'no-official-row'], 'a firm that has filed no year yet');
});
check('two ends mean the same period up to seven days apart, not from eight on', () => {
  const start = by => at({ statements: change(STATEMENTS.air, s => { s.newest.end = moved(s.newest.end, by); }) }, 'timeseries.revenueQ[]')[1];
  const cell = by => at({ statements: change(STATEMENTS.air, s => { const c = s.quarters[1].grossProfit; c.start = moved(c.start, by); c.end = moved(c.end, by); }) }, 'timeseries.grossProfitQ[1]');
  const year = by => at({ statements: change(ANNUAL, s => { s.years[0].end = moved(s.years[0].end, -by); }) }, 'annual.annualRev[]')[1];
  for (const by of [7, -7]) assert.deepEqual([start(by), cell(by)[1]], [undefined, undefined], String(by));
  assert.equal(year(7), undefined);
  for (const by of [8, 13, 19]) {
    assert.deepEqual([start(by), start(-by)], ['refused:newest-period-has-no-quarter', 'refused:rows-newer-than-the-newest-report'], String(by));
    for (const b of [by, -by]) assert.deepEqual(cell(b), [null, 'refused:period-differs-from-its-row'], String(b));
    assert.equal(year(by), 'refused:newest-year-has-no-row', String(by));
  }
});
check('growth is refused when the quarter of the year before stands in a row of another period', () => {
  const p = 'metrics.revenueGrowthYoY.value', then = STATEMENTS.air.quarters.findIndex(q => q.revenue.end === STATEMENTS.air.derived.growthYoY.priorEnd);
  assert.ok(then > 3 && at({ statements: STATEMENTS.air }, p)[0] > 0);
  assert.deepEqual(at({ statements: change(STATEMENTS.air, s => { s.quarters[then].end = moved(s.quarters[then].end, -20); }) }, p), [null, 'refused:a-part-of-it-is-empty']);
});

check('the loader takes the growth only when it follows from both columns of the newest report', () => {
  const own = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-official-statements', 'own-comparison.json'), 'utf8')).HL, HL = '0001193125-26-445748', HL25 = '0001193125-25-267093';
  const store = require('../lib/sec-official-statements.js').officialStatements({ cik: own.cik, facts: own.facts }, { asOf: '2026-12-19', sic: own.sic, filings: own.filings, prints: own.prints });
  const growthAt = (change = () => {}) => { const s = copy(store); change(s, s.comparison, s.derived.growthYoY); const { snapshot, sources, empty } = officialSnapshot(RAW.AIR, { statements: s }), p = 'metrics.revenueGrowthYoY.value'; return [snapshot.metrics.revenueGrowthYoY.value, empty[p] || sources[p], snapshot]; };
  const [value, label, snapshot] = growthAt();
  assert.deepEqual([Math.round(value * 10) / 10, label.accns, label.derivation, label.parts], [24.9, [HL], 'against-own-comparison', ['quarters[0].revenue', 'comparison.revenue']]);
  assert.equal(snapshot.timeseries.revenueQ[4], null, 'the series keeps its gap');
  const two = 'refused:not-two-columns-of-the-newest-report', parts = 'refused:period-differs-from-its-parts';
  for (const [change, why] of [[(s) => { delete s.comparison; }, 'refused:a-part-of-it-is-empty'], [(s, c) => { c.revenue.value = null; }, 'refused:a-part-of-it-is-empty'], [(s, c) => { c.end = '2025-06-30'; }, 'refused:a-part-of-it-is-empty'],
    [(s, c) => { c.revenue.accn = HL25; }, two], [(s, c) => { c.revenue.label = 'Total sales'; }, two], [(s, c) => { c.revenue.concept = 'Revenues'; }, two], [(s, c) => { c.revenue.derivation = 'YTD-minus-YTD'; }, two], [(s) => { s.quarters[0].revenue.derivation = 'YTD-minus-YTD'; }, two], [(s) => { s.newest.accn = HL25; }, two],
    [(s, c, g) => { const row = s.quarters.find(q => q.end === '2025-09-30'); row.end = c.end = c.revenue.end = g.priorEnd = '2025-09-19'; }, parts], // 376 days before
    [(s, c) => { c.revenue.unit = 'CAD'; }, parts], [(s, c, g) => { g.priorEnd = '2025-09-29'; }, parts], [(s, c) => { c.revenue.value = -1; }, parts],
    [(s, c) => { c.revenue.value += 1e6; }, 'refused:does-not-follow-from-its-parts'], [(s, c, g) => { g.value += 1; }, 'refused:does-not-follow-from-its-parts']]) assert.deepEqual(growthAt(change).slice(0, 2), [null, why], String(change));
});

const { quarterCandidate, g31Shadow } = require('../lib/g31-recency.js'), { growthView } = require('../lib/growth-revenue.js'), axes = require('../src/scoring/axes.js');
const { annualPairGateReason, axisPairBlocked } = require('../lib/annual-pairs.js'), { captureSnapshot } = require('../lib/export-provenance.js');
/** The real records of Hecla out of the reader; the older report of 2025 gives the year-ago quarter differently. */
const hecla = () => {
  const own = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sec-official-statements', 'own-comparison.json'), 'utf8')).HL;
  return require('../lib/sec-official-statements.js').officialStatements({ cik: own.cik, facts: own.facts }, { asOf: '2026-12-19', sic: own.sic, filings: own.filings, prints: own.prints });
};
const rate = leg => (leg.pct === null ? leg.reason : [leg.basis, Math.round(leg.pct * 10) / 10, leg.periodEnd, leg.priorPeriodEnd]);

check('growth of the newest quarter reads the two columns of the newest report; nothing else sees the comparison', () => {
  const { snapshot, sources, empty } = officialSnapshot(RAW.AIR, { statements: hecla() }), { growthComparison: own, ...without } = snapshot;
  assert.deepEqual(own, { value: 315998e3, end: '2025-09-30', currentEnd: '2026-09-30', accn: '0001193125-26-445748', basis: 'official-statement' });
  for (const k of Object.keys(own)) assert.ok(sources['growthComparison.' + k].accns.length && !empty['growthComparison.' + k], k);
  assert.deepEqual(rate(g31Shadow(snapshot).v1), ['quarter', 24.9, '2026-09-30', '2025-09-30']);
  assert.equal(rate(g31Shadow(without).v1)[0], 'year', 'without it the board falls back to the year');
  const shown = captureSnapshot(snapshot), [a, b] = shown.inputs;
  assert.deepEqual([a, b].map(i => [i.fieldPath, i.normalizedValue, i.periodEnd]), [['timeseries.revenueQ.0', 394820e3, '2026-09-30'], ['growthComparison.value', 315998e3, '2025-09-30']], 'the export names both operands');
  assert.deepEqual([a, b].map(i => [i.sourceType, i.provider, i.filingAccession]), Array(2).fill(['filing', 'SEC (company filing)', own.accn]), 'both stand in one filing');
  assert.deepEqual(captureSnapshot(without).inputs.map(i => [i.sourceType, i.filingAccession]), Array(2).fill(['filing', undefined]), 'the switch names every official pair a filing; no other pair gets a number');
  assert.deepEqual([b.sourceType, b.provider, (a.normalizedValue / b.normalizedValue - 1) * 100], ['filing', 'SEC (company filing)', shown.leg.pct]);
  assert.deepEqual(g31Shadow(snapshot).v2, g31Shadow(without).v2);
  const moved = Object.keys(axes).filter(f => typeof axes[f] === 'function' && JSON.stringify(axes[f](snapshot)) !== JSON.stringify(axes[f](without)));
  assert.deepEqual(moved.sort(), ['revGrowthLevel', 'revYoYComponents', 'ruleOfX'].filter(f => moved.includes(f)), 'growth itself, its components and the sum of growth and margin; no other axis');
  assert.ok(moved.includes('revGrowthLevel') && moved.includes('revYoYComponents'));
  for (const [f, i] of [['revenueQ', 1], ['revenueQ', 2], ['grossProfitQ', 0]]) assert.deepEqual(quarterCandidate(snapshot, f, i), quarterCandidate(without, f, i), f + i);
  const profit = o => change(o, x => { x.timeseries.grossProfitQ[0] = { value: 1e8 }; x.timeseries.grossProfitQEnds[0] = '2026-09-30'; x.meta.statementPeriods.grossProfitQ[0] = { ...x.meta.statementPeriods.revenueQ[0] }; });
  assert.equal(quarterCandidate(profit(snapshot), 'grossProfitQ').pct, null, 'revenue is no partner of a profit');
  assert.equal(officialSnapshot({ ...RAW.AIR, growthComparison: { value: 1 } }, {}).snapshot.growthComparison, undefined, 'never taken from the input');
});
check('the comparison steps in only beside the newest quarter and only for the missing year-ago one', () => {
  const s = officialSnapshot(RAW.AIR, { statements: hecla() }).snapshot, of = fn => rate(quarterCandidate(change(s, fn))), none = 'Das Vorjahresquartal fehlt oder die undatierte Quartalsreihe hat eine Lücke.';
  assert.equal(of(() => {})[1], 24.9);
  const fill = x => { x.timeseries.revenueQ[4] = { value: 409542e3 }; x.timeseries.revenueQEnds[4] = '2025-09-30'; x.meta.statementPeriods.revenueQ[4] = { ...x.meta.statementPeriods.revenueQ[0], end: '2025-09-30' }; }, there = of(fill);
  assert.equal(there[1], -3.6, 'a quarter of the series always goes first');
  assert.deepEqual(captureSnapshot(change(s, fill)).inputs.map(i => i.fieldPath), ['timeseries.revenueQ.0', 'timeseries.revenueQ.4']);
  assert.equal(of(x => { const n = x.timeseries.revenueQ.length; for (let i = 1; i < n; i++) x.timeseries.revenueQ[i] = x.timeseries.revenueQEnds[i] = x.meta.statementPeriods.revenueQ[i] = null; })[1], 24.9, 'also where no other quarter has a day (N-able)');
  assert.equal(of(x => { x.growthComparison.currentEnd = '2026-06-30'; }), none, 'beside another quarter');
  assert.equal(of(x => { x.growthComparison.value = 0; }), none);
  assert.match(of(x => { x.timeseries.revenueQ[0] = null; x.timeseries.revenueQEnds[0] = null; x.meta.statementPeriods.revenueQ[0] = null; }), /Vorjahresquartal fehlt/);
  assert.match(of(x => { x.growthComparison.end = '2025-06-30'; }), /Tage auseinander/, 'the period gate judges it like every pair');
  assert.throws(() => of(x => { delete x.officialRecord; for (const f of Object.keys(x.meta.statementPeriods)) delete x.meta.statementPeriods[f]; }), /comparison quarter in a record without the stamp/);
  assert.throws(() => of(x => { delete x.growthComparison.basis; }), /comparison quarter without a mark/);
});
check('no comparison goes along where the loader refuses its growth, or without a rate for the currency', () => {
  const of = fn => { const { snapshot, empty } = officialSnapshot(RAW.AIR, { statements: change(hecla(), fn) }); return [snapshot.growthComparison, empty['growthComparison.value']]; };
  assert.deepEqual(of(s => { s.derived.growthYoY.value += 1; }), [undefined, 'refused:does-not-follow-from-its-parts']);
  assert.deepEqual(of(s => { s.derived.growthYoY = { value: null, reason: 'x' }; }), [undefined, 'statements:x']);
  const both = of(s => { const r = s.comparison.revenue; s.quarters.find(q => q.end === '2025-09-30').revenue = r; s.derived.growthYoY = { ...s.derived.growthYoY, derivation: 'against-year-ago' }; });
  assert.deepEqual(both, [undefined, 'growth-does-not-rest-on-it'], 'a growth of the series needs no comparison');
  for (const revenue of [{ value: null, reason: 'not-on-statement' }, { ...hecla().quarters[0].revenue, start: '2025-07-01', end: '2025-09-30' }]) assert.deepEqual(of(s => { s.quarters.find(q => q.end === '2025-09-30').revenue = revenue; }), [undefined, 'refused:year-ago-quarter-is-not-in-two-versions']);
  assert.deepEqual(of(s => { s.quarters = s.quarters.filter(q => q.end !== '2025-09-30'); }), [undefined, 'refused:year-ago-quarter-is-not-in-two-versions']);
  const cad = change(hecla(), s => { s.currency = 'CAD'; for (const c of [...s.quarters, ...s.years].flatMap(Object.values).concat(s.comparison.revenue)) if (c?.unit === 'USD') c.unit = 'CAD'; });
  assert.equal(officialSnapshot(RAW.AIR, { statements: cad }).snapshot.growthComparison, undefined);
  const paid = officialSnapshot(RAW.AIR, { statements: cad, fx: FX }).snapshot;
  assert.equal(paid.growthComparison.value, 315998e3 * PARTS.usdPerUnit.CAD.usdPerUnit);
  assert.equal(rate(g31Shadow(paid).v1)[1], 24.9);
});
check('a producer compares revenue before price hedges on both sides, or shows no quarter growth', () => {
  // Hecla with the code of an oil producer and invented figures before hedging: 300 against 200 million.
  const { withRevenueBeforeHedging } = require('../lib/sec-hedge-revenue.js'), base = withRevenueBeforeHedging({ ...hecla(), sic: '1311' }, '1311', () => []);
  const of = (now, ago) => officialSnapshot(RAW.AIR, { statements: change(base, s => { if (now) s.quarters[0].revenueBeforeHedging = { ...s.quarters[0].revenue, value: now }; if (ago) s.comparison.revenueBeforeHedging = { ...s.comparison.revenue, value: ago }; }) });
  const both = of(300e6, 200e6);
  assert.deepEqual([both.snapshot.growthComparison.beforeHedging, rate(quarterCandidate(growthView(both.snapshot)))[1], rate(g31Shadow(both.snapshot).v1)[1]], [200e6, 50, 50]);
  assert.deepEqual(captureSnapshot(both.snapshot).inputs.map(i => [i.fieldPath, i.normalizedValue, i.metricDefinition]), [['growthRevenue.revenueQ.0', 300e6, 'Revenue before price hedges'], ['growthComparison.beforeHedging', 200e6, 'Revenue before price hedges']]);
  for (const [now, ago] of [[300e6, 0], [0, 200e6]]) { const r = of(now, ago); assert.equal(quarterCandidate(growthView(r.snapshot)).pct, null); assert.notEqual(rate(g31Shadow(r.snapshot).v1)[0], 'quarter'); }
  assert.ok(of(300e6, 0).empty['growthComparison.beforeHedging']);
});
check('year growth of an official record needs two years of one length (Greif, eleven months to 30.09.2025)', () => {
  const gef = load('years').gef, s = officialSnapshot(RAW.AIR, { statements: gef }).snapshot, marks = s.meta.statementPeriods.annualRev;
  assert.deepEqual([gef.derived.year.revenueGrowth.reason, marks.map(m => m.days), s.annual.annualRev.map(r => r.value / 1e6)], ['durations-differ', [365, 334], [4376.8, 3933.1]]);
  assert.equal(rate(g31Shadow(s).v1), 'Die beiden Geschäftsjahre sind unterschiedlich lang (365 und 334 Tage); Wachstum nicht gezeigt.');
  assert.deepEqual([axisPairBlocked(s, 'annualRev', 0, 1), axisPairBlocked(s, 'annualGP', 0, 1), axes.gpGrowth(s)], [true, true, null]);
  assert.match(g31Shadow(officialSnapshot(RAW.AIR, { statements: change(gef, x => { x.years[1].revenue = { value: null, reason: 'not-on-statement' }; }) }).snapshot).v1.reason, /^Kein gültiges Wertepaar/, 'an empty year keeps its own reason');
  const at = days => { const c = change(s, x => { x.meta.statementPeriods.annualRev[1].days = days; }); return [annualPairGateReason(c, 'annualRev', 0, 1), g31Shadow(c).v1.pct !== null]; };
  for (const days of [355, 357, 373, 375]) assert.deepEqual(at(days), [null, true], 'ten days more or less are the calendar (KBR 371 against 363): ' + days);
  for (const days of [354, 376]) assert.equal(at(days)[1], false, String(days));
  const older = change(s, x => { for (const list of Object.values(x.meta.statementPeriods)) for (const m of list) if (m) delete m.days; }), again = /write the records again/;
  for (const read of [() => at(undefined), () => g31Shadow(older), () => axes.gpGrowth(older), () => axes.revAcceleration(older)]) assert.throws(read, again, 'a record of before the rule stops the run: ' + read);
  assert.match(annualPairGateReason(change(s, x => { x.annual.annualRev[1] = null; x.meta.statementPeriods.annualRev[1] = null; }), 'annualRev', 0, 1), /nicht belegt|fehl/i, 'an empty year is no older record');
  const { yearsOfOtherLength } = require('../lib/official-record.js');
  assert.throws(() => yearsOfOtherLength(older, 'annualRev', 0, 1), again, 'the length rule itself, whoever calls it');
  assert.deepEqual(yearsOfOtherLength(change(s, x => { x.annual.annualRev = [null, null]; x.meta.statementPeriods.annualRev = [null, null]; }), 'annualRev', 0, 1), [null, null], 'two empty years do not agree');
  const today = change(s, x => { delete x.officialRecord; for (const list of Object.values(x.meta.statementPeriods)) for (const m of list) if (m) { delete m.basis; delete m.days; } });
  assert.deepEqual([annualPairGateReason(today, 'annualRev', 0, 1), Math.round(g31Shadow(today).v1.pct * 10) / 10], [null, 11.3], 'a record of today is judged as before');
});

check('amounts are converted once with a dated rate; growth, margins and share counts are not', () => {
  const s = STATEMENTS.cp, rate = PARTS.usdPerUnit.CAD, { snapshot, sources } = officialSnapshot(RAW.AIR, { statements: s, fx: FX });
  assert.equal(snapshot.timeseries.revenueQ[0].value, s.quarters[0].revenue.value * rate.usdPerUnit);
  assert.equal(snapshot.metrics.revenueTTM.value, s.derived.ttm.revenue.value * rate.usdPerUnit);
  assert.equal(snapshot.metrics.operatingMargin.value, s.derived.margins.operating.value);
  assert.equal(snapshot.metrics.revenueGrowthYoY.value, s.derived.growthYoY.value);
  assert.equal(snapshot.annual.annualShares[0], s.years[0].dilutedShares.value);
  const l = sources['timeseries.revenueQ[0].value'];
  assert.deepEqual([l.unit, l.originalCurrency, l.originalValue, l.rate, l.rateDate, l.rateSource], ['USD', 'CAD', s.quarters[0].revenue.value, rate.usdPerUnit, rate.rateDate, rate.source]);
  assert.deepEqual([snapshot.meta.reportingCurrency, snapshot.meta.reportingCurrencyOriginal, snapshot.meta.fxConverted, snapshot.meta.fxRateApplied], ['USD', 'CAD', true, rate.usdPerUnit]);
});
check('without a usable rate a foreign amount stays empty, it never enters unconverted', () => {
  const s = STATEMENTS.cp, p = 'timeseries.revenueQ[0]', withRate = r => ({ statements: s, fx: { rates: { CAD: r } } }), good = PARTS.usdPerUnit.CAD;
  assert.deepEqual(at({ statements: s }, p), [null, 'store-not-given']);
  assert.deepEqual(at(withRate(undefined), p), [null, 'fx:no-rate-given']);
  assert.deepEqual(at(withRate({ ok: false, currency: 'CAD', reason: 'unknown-currency' }), p), [null, 'fx:unknown-currency']);
  assert.deepEqual(at(withRate({ ...good, ageDays: 11 }), p), [null, 'fx:rate-too-old']);
  assert.deepEqual(at(withRate({ ...good, rateDate: undefined }), p), [null, 'refused:label-incomplete:fx']);
  assert.deepEqual(at(withRate({ ...good, currency: 'TWD' }), p), [null, 'refused:label-incomplete:fx']);
  assert.ok(officialSnapshot(RAW.AIR, { statements: s }).snapshot.metrics.operatingMargin.value !== null, 'a margin needs no rate');
});
check('a store status other than ok, a newer filed report or parts of another firm leave the figures empty', () => {
  assert.deepEqual(at({ statements: STATEMENTS.foreign }, 'metrics.revenueTTM.value'), [null, 'statements:' + STATEMENTS.foreign.status]);
  const newer = change(PARTS.dates.air, d => { d.periods.unshift({ ...copy(d.periods[0]), periodEnd: '2026-11-30' }); });
  assert.deepEqual(at({ statements: STATEMENTS.air, dates: newer }, 'metrics.revenueTTM.value'), [null, 'statements:newer-report-not-read']);
  assert.deepEqual(at({ statements: STATEMENTS.air, dates: PARTS.dates.mu }, 'metrics.revenueTTM.value'), [null, 'refused:parts-of-different-firms']);
  assert.deepEqual(at({ dates: PARTS.dates.mu, listing: { ...LISTING, cik: undefined } }, 'meta.filingDate'), [null, 'refused:part-of-another-listing']);
});

check('a lower bound never becomes a market value; it stands in its own block with every class and its evidence', () => {
  const size = { ...PARTS.size.bound, cik: LISTING.cik }, bound = size.marketCapLowerBound;
  const { snapshot, sources, empty } = officialSnapshot(RAW.AIR, { size, listing: LISTING });
  assert.equal(snapshot.marketCap.value, null); assert.equal(snapshot.marketCap.source, null);
  assert.equal(empty['marketCap.value'], 'size:' + size.marketCap.reason);
  const { marketCapLowerBound: got, ...rest } = snapshot;
  assert.ok(!JSON.stringify(rest).includes(String(bound.value)));
  assert.deepEqual([got.value, got.currency, got.priceDay, got.countDay, got.classes.length], [bound.value, 'USD', bound.priceDay, bound.countDay, bound.classes.length]);
  assert.deepEqual([got.classes[0].accn, got.classes[0].countLow, got.classes[0].price], [bound.classes[0].sources.accn, bound.classes[0].countLow, bound.classes[0].price]);
  assert.equal(sources['marketCapLowerBound.value'].derivation, 'lower-bound');
});
check('the value of the listed shares stands under its own name and label, beside an empty market value only', () => {
  const size = change({ ...PARTS.size.bound, cik: LISTING.cik }, (s) => { const c = s.marketCapLowerBound.classes; s.listedSharesValue = { value: c.reduce((n, x) => n + x.count * x.price, 0), currency: 'USD', label: 'Wert der notierten Aktien', shares: c[0].count, priceDay: s.marketCapLowerBound.priceDay, countDay: s.marketCapLowerBound.countDay }; });
  const build = (s) => officialSnapshot(RAW.AIR, { size: s, listing: LISTING }), { snapshot, sources } = build(size), { listedSharesValue: got, ...rest } = snapshot;
  assert.deepEqual(got, size.listedSharesValue); assert.equal(snapshot.marketCap.value, null); assert.ok(!JSON.stringify(rest).includes(String(got.value)));
  assert.equal(sources['listedSharesValue.value'].derivation, 'sum-over-listed-classes');
  assert.deepEqual(require('../configs/snapshot-field-classes.json').entries.filter((e) => e.anchor === 'listedSharesValue').map((e) => e.path).sort(), Object.keys(got).map((k) => 'listedSharesValue.' + k).sort());
  for (const [fn, why] of [[(s) => { s.listedSharesValue.value *= 1.01; }, 'refused:value-does-not-follow-from-its-classes'], [(s) => { s.listedSharesValue.currency = 'EUR'; }, 'refused:currency-is-not-usd'], [(s) => { s.listedSharesValue.label = ''; }, 'refused:label-incomplete:label']]) {
    const bad = build(change(size, fn)); assert.equal(bad.snapshot.listedSharesValue, undefined); assert.equal(bad.empty['listedSharesValue.value'], why);
  }
  assert.equal(build({ ...SIZE, listedSharesValue: size.listedSharesValue }).snapshot.listedSharesValue, undefined, 'never beside a market value');
  assert.equal(officialSnapshot({ ...RAW.AIR, listedSharesValue: { value: 9e12 } }, { size: PARTS.size.bound && { ...PARTS.size.bound, cik: LISTING.cik }, listing: LISTING }).snapshot.listedSharesValue, undefined, 'the vendor sends no such field');
});
check('a lower bound that does not follow from its classes, counts one twice or lacks evidence is refused', () => {
  const why = (fn) => { const { snapshot, empty } = officialSnapshot(RAW.AIR, { size: change({ ...PARTS.size.bound, cik: LISTING.cik }, s => fn(s.marketCapLowerBound, s)), listing: LISTING }); assert.equal(snapshot.marketCapLowerBound, undefined); return empty['marketCapLowerBound.value']; };
  assert.equal(why(b => { b.value *= 1.01; }), 'refused:bound-does-not-follow-from-its-classes');
  assert.equal(why(b => { b.classes.push(copy(b.classes[0])); b.value *= 2; }), 'refused:class-counted-twice');
  assert.equal(why(b => { b.classes[0].countLow = b.classes[0].count * 2; }), 'refused:bound-above-the-count');
  assert.equal(why(b => { b.classes[0].sources.accn = null; }), 'refused:label-incomplete:classes');
  assert.equal(why(b => { b.currency = 'EUR'; }), 'refused:currency-is-not-usd');
  assert.equal(why((b, s) => { s.marketCapLowerBound = null; s.lowerBoundReason = 'no-listed-class'; }), 'size:no-listed-class');
  // With a market value there is no bound; a bound sent by the vendor is no field of the input.
  assert.equal(officialSnapshot({ ...RAW.AIR, marketCapLowerBound: { value: 9e12, currency: 'USD' } }, { size: SIZE, listing: LISTING }).snapshot.marketCapLowerBound, undefined);
  assert.equal(officialSnapshot({ ...RAW.AIR, officialRecord: 'x' }, {}).snapshot.officialRecord, 'lib/official-snapshot.js v1');
});
check('the market value of the real size record passes; without one of its four label parts it is refused', () => {
  for (const part of ['source', 'accn', 'countDay', 'priceDay']) for (const gone of [null, undefined]) {
    const { snapshot, sources, empty } = officialSnapshot(RAW.AIR, { size: change(SIZE, s => { s.marketCap[part] = gone; }), listing: LISTING });
    assert.deepEqual([snapshot.marketCap.value, empty['marketCap.value'], sources['marketCap.value']], [null, 'refused:label-incomplete:' + part, undefined]);
    assert.equal(snapshot.marketCap.asOf, RAW.AIR.marketCap.asOf);
  }
  const { snapshot, sources } = officialSnapshot(RAW.AIR, { size: SIZE, listing: LISTING });
  assert.equal(snapshot.marketCap.value, PARTS.size.full.marketCap.value);
  assert.equal(snapshot.marketCap.asOf, PARTS.share.priceDay, 'the time beside an official value is its own price day, not that of the vendor value');
  assert.deepEqual([sources['marketCap.value'].accns, sources['marketCap.value'].end], [[PARTS.share.accn], PARTS.share.asOf]);
  assert.deepEqual(at({ size: change(SIZE, s => { s.marketCap.currency = 'CAD'; }), listing: LISTING }, 'marketCap.value'), [null, 'refused:currency-is-not-usd']);
});
check('a market value by class rights names both filings; without a value the reason of the rights stands beside the first one', () => {
  const byRight = { accn: '0000000001-26-000001', period: '2025-12-31', classes: [] }, { snapshot, sources } = officialSnapshot(RAW.AIR, { size: change(SIZE, s => { s.marketCap.byRight = byRight; }), listing: LISTING });
  assert.equal(snapshot.marketCap.value, PARTS.size.full.marketCap.value);
  assert.deepEqual([sources['marketCap.value'].accns, sources['marketCap.value'].derivation], [[PARTS.share.accn, byRight.accn], 'sum-over-classes-by-right']);
  const none = change({ ...PARTS.size.bound, cik: LISTING.cik }, s => { s.marketCap.rightsReason = 'units-outside-the-cover-page'; });
  assert.deepEqual(at({ size: none, listing: LISTING }, 'marketCap.value'), [null, 'size:' + none.marketCap.reason + ':units-outside-the-cover-page']);
});
check('a price whose quote currency was only assumed stays empty: the mapper with no quote currency and statements in CNY', () => {
  const { log, warn } = console;
  console.log = console.warn = () => {}; // pull-yahoo.js prints its FX table on load
  let build, pull;
  try {
    pull = require('../pull-yahoo.js');
    build = quote => {
      const snap = pull._convertSnapshotToUSD(pull.mapYahooToCanonical({ price: { regularMarketPrice: 80, ...quote }, summaryDetail: { marketCap: 1e9, fiftyTwoWeekHigh: 90 }, financialData: { financialCurrency: 'CNY', targetMeanPrice: 100, targetMedianPrice: 100, numberOfAnalystOpinions: 4 } }, { ticker: 'SYNTH' }, '2026-11-21T00:00:00Z'));
      return { ...snap, price: { regularMarketPrice: 80 * pull._resolveTradingFx(null, snap).factor, currencyUnit: 'USD' } }; // as _stampFullPullPrice, which is not exported
    };
  } finally { Object.assign(console, { log, warn }); }
  console.warn = () => {};
  try {
    const guessed = build({}), named = build({ currency: 'HKD' });
    assert.deepEqual([guessed.meta.tradingCurrency, guessed.meta.tradingCurrencyAssumed, named.meta.tradingCurrencyAssumed], ['CNY', true, false]);
    assert.notEqual(guessed.price.regularMarketPrice, named.price.regularMarketPrice, 'the guess changes the price');
    const { snapshot, empty } = officialSnapshot(guessed, {}), result = leaves(snapshot);
    for (const p of ['price.regularMarketPrice', 'price.currencyUnit', 'meta.tradingCurrency', 'metrics.targetMeanPrice.value', 'metrics.targetMedianPrice.value']) {
      assert.equal(empty[p], 'quote-currency-assumed', p); assert.ok(!result.has(p), p);
    }
    assert.ok(!JSON.stringify(snapshot).includes('CNY') && snapshot.metrics.fiftyTwoWeekHigh.value === null);
    assert.equal(snapshot.metrics.numberOfAnalystOpinions.value, 4, 'a count needs no currency');
    const ok = officialSnapshot(named, {});
    assert.deepEqual([ok.snapshot.price, ok.snapshot.meta.tradingCurrency, ok.snapshot.metrics.targetMeanPrice.value], [named.price, 'HKD', named.metrics.targetMeanPrice.value]);
    assert.ok(!Object.values(ok.empty).includes('quote-currency-assumed'));
    // A later price-only run whose quote names HKD clears the mark, but the targets keep the guessed rate of the full pull.
    const later = copy(guessed), before = later.metrics.targetMeanPrice.value;
    pull._stampeHandelskurs(later.meta, pull._resolveTradingFx({ currency: 'HKD' }, later));
    assert.deepEqual([later.meta.tradingCurrencyAssumed, later.meta.tradingCurrency, later.meta.tradingCurrencyOriginal, later.metrics.targetMeanPrice.value], [false, 'CNY', 'HKD', before]);
    const lost = officialSnapshot(later, {});
    for (const p of ['meta.tradingCurrency', 'price.regularMarketPrice', 'metrics.targetMeanPrice.value']) assert.equal(lost.empty[p], 'quote-currency-assumed', p);
  } finally { console.warn = warn; }
});
check('board words, filing day and listing key: open or unlabelled records stay empty', () => {
  assert.deepEqual(at({ sector: PARTS.sector.open }, 'meta.sector'), [null, 'sector:ungeklaert']);
  assert.deepEqual(at({ sector: PARTS.sector.exclusion }, 'meta.industry'), [null, 'sector:open-exclusion']);
  assert.deepEqual(at({ sector: { ...PARTS.sector.mapped, mapVersion: null } }, 'meta.sector'), [null, 'refused:label-incomplete:sic,mapVersion']);
  assert.deepEqual(at({ dates: change(PARTS.dates.air, d => { delete d.periods[0].regulatoryFilingDate.source.accn; }) }, 'meta.filingDate'), [null, 'refused:label-incomplete:form,accn']);
  assert.deepEqual(at({ listing: { ticker: 'AIR' } }, 'meta.ticker'), [null, 'refused:label-incomplete:listing']);
  assert.deepEqual(at({ ...FULL, listing: undefined }, 'identifier.value'), [null, 'store-not-given']);
});
check('the size record has to name the firm of the listing', () => {
  const of = (size, listing) => at({ size, listing }, 'marketCap.value'), other = '0001090872';
  assert.deepEqual(of(SIZE, LISTING), [SIZE.marketCap.value, undefined]);
  assert.deepEqual(of({ ...SIZE, cik: other }, LISTING), [null, 'refused:size-of-another-firm']);
  assert.deepEqual(of({ ...SIZE, cik: null }, LISTING), [null, 'refused:size-names-no-firm']);
  assert.ok(!('cik' in PARTS.size.full), 'the fixture is the older shape');
  assert.deepEqual(of(PARTS.size.full, LISTING), [null, 'refused:size-names-no-firm'], 'the older shape without the field counts as null');
  for (const listing of [{ ...LISTING, cik: undefined }, { ...LISTING, source: 'Yahoo' }, undefined]) assert.deepEqual(of(SIZE, listing), [null, 'refused:listing-names-no-firm-for-the-size']);
  assert.deepEqual(at({ size: SIZE, listing: { ...LISTING, cik: undefined } }, 'meta.ticker'), ['AIR', undefined], 'the listing key itself does not need the number');
  const wrong = officialSnapshot(RAW.AIR, { ...FULL, size: { ...SIZE, cik: other } });
  assert.ok(wrong.snapshot.metrics.revenueTTM.value > 0 && wrong.empty['marketCap.source'] === 'refused:size-of-another-firm', 'only the size falls');
  for (const source of ['Yahoo', 'yahoo_quoteSummary', 'vendor', 'snapshots/A.json']) assert.deepEqual(of(change(SIZE, s => { s.marketCap.source = source; }), LISTING), [null, 'refused:size-source-is-no-filing'], source);
});
check('parts with two SEC numbers are all refused, and a sector of another code too', () => {
  const two = officialSnapshot(RAW.AIR, { ...FULL, dates: change(PARTS.dates.air, d => { d.cik = '0000000002'; }) });
  // A part without a number of its own falls too: nobody can say whose it is.
  for (const p of ['metrics.revenueTTM.value', 'marketCap.value', 'meta.sector', 'meta.filingDate']) assert.equal(two.empty[p], 'refused:parts-of-different-firms', p);
  const admission = cik => ({ ...FULL, admission: change(PARTS.admission, a => { a.evidence.identifier.cik = cik; }) }), p = 'metrics.revenueTTM.value';
  assert.deepEqual(at(admission('0000000002'), p), [null, 'refused:parts-of-different-firms']);
  assert.ok(at(admission('1750'), p)[0] > 0, 'the same number without its zeros is the same firm');
  assert.deepEqual(at({ ...FULL, listing: { ...LISTING, cik: '0000000002' } }, p), [null, 'refused:parts-of-different-firms']);
  const coded = sic => at({ statements: change(STATEMENTS.air, s => { s.sic = sic; }), sector: PARTS.sector.mapped }, 'meta.sector');
  assert.deepEqual([coded(PARTS.sector.mapped.sic), coded('3720')], [['Technology', undefined], [null, 'refused:sector-code-of-another-firm']]);
});
check('the number of a sector record counts like the others', () => {
  const sector = { ...SECTOR, cik: '0000000002' };
  for (const [parts, p] of [[{ statements: STATEMENTS.air, sector }, 'metrics.revenueTTM.value'], [{ sector, listing: LISTING }, 'meta.sector']]) assert.deepEqual(at(parts, p), [null, 'refused:parts-of-different-firms']);
});
check('once a listing is handed in, statements, sector and dates need its number', () => {
  const PATHS = { statements: 'metrics.revenueTTM.value', sector: 'meta.sector', dates: 'meta.filingDate' };
  const whys = (listing, parts = {}) => Object.values(PATHS).map(p => at({ ...FULL, listing, ...parts }, p)[1]), all = why => [why, why, why];
  assert.deepEqual(whys(LISTING), all(undefined));
  for (const cik of [undefined, null, '']) assert.deepEqual(whys({ ...LISTING, cik }), all('refused:listing-names-no-firm'), String(cik));
  for (const cik of ['CIK0000001750', 'CIK0000009999', '0', 'x', {}]) assert.deepEqual(whys({ ...LISTING, cik }), all('refused:listing-number-unreadable'), String(cik));
  assert.deepEqual(whys({ ...LISTING, cik: '0000000002' }), all('refused:parts-of-different-firms'));
  for (const listing of [{ ...LISTING, source: 'Yahoo' }, {}, 7]) assert.deepEqual(whys(listing), all('refused:listing-cannot-be-used'));
  for (const part of Object.keys(PATHS)) {
    const of = cik => at({ ...FULL, [part]: { ...FULL[part], cik } }, PATHS[part])[1];
    assert.equal(of('CIK0000009999'), 'refused:part-number-unreadable', part);
    // The sector record has no number; its code has to be the one of the statement record.
    assert.equal(of(undefined), part === 'sector' ? undefined : 'refused:part-names-no-firm', part);
  }
  // Without a listing there is nothing to compare with: the parts are taken as they come.
  for (const listing of [undefined, null]) assert.deepEqual(whys(listing), all(undefined));
});
check('a listing key comes from a directory: a source that names the vendor or the snapshot is refused', () => {
  for (const source of ['Yahoo', 'yahoo_quote', 'yfinance', 'vendor list', 'snapshot meta.ticker', 'snapshots/AIR.json']) for (const p of ['meta.ticker', 'identifier.value'])
    assert.deepEqual(at({ listing: { ...LISTING, source } }, p), [null, 'refused:listing-source-is-no-directory'], source);
  for (const source of ['', null, undefined]) assert.deepEqual(at({ listing: { ...LISTING, source } }, 'meta.ticker'), [null, 'refused:label-incomplete:listing']);
  assert.deepEqual(at({ listing: { ...LISTING, source: 'Nasdaq symbol directory' } }, 'meta.ticker'), ['AIR', undefined]);
});
check('totalCash takes only a line whose concept is cash and cash equivalents', () => {
  const b = STATEMENTS.air.balance.findIndex(r => r.yearEnd), of = concept => at({ statements: change(STATEMENTS.air, s => { s.balance[b].cash.concept = concept; }) }, 'annual.annualBalance[0].totalCash');
  for (const ok of ['CashAndCashEquivalentsAtCarryingValue', 'Cash', 'CashAndDueFromBanks']) assert.deepEqual(of(ok), [STATEMENTS.air.balance[b].cash.value, undefined], ok);
  for (const other of ['CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', 'CashCashEquivalentsAndShortTermInvestments', 'CashEquivalentsAtCarryingValue', 'cvx:CashAndCashEquivalentsExcludingTimeDeposits'])
    assert.deepEqual(of(other), [null, 'cash-line-is-another-quantity'], other);
  const { snapshot, empty } = officialSnapshot(RAW.AIR, { statements: change(STATEMENTS.air, s => { s.balance[b].cash.concept = 'CashEquivalentsAtCarryingValue'; delete s.balance[b].cash.accn; }) });
  assert.match(empty['annual.annualBalance[0].totalCash'], /^refused:label-incomplete/, 'a missing label is still named as such');
  assert.ok(snapshot.annual.annualBalance[0].totalAssets > 0 && snapshot.annual.annualBalanceEnds[0], 'the rest of the balance sheet stays');
});
check('admission is shaped as { admitted, failedPoints, notes, evidence } and writes nothing into the snapshot', () => {
  assert.ok(typeof PARTS.admission.admitted === 'boolean' && Array.isArray(PARTS.admission.failedPoints) && Array.isArray(PARTS.admission.notes) && PARTS.admission.evidence);
  assert.deepEqual(officialSnapshot(RAW.AIR, { admission: PARTS.admission }).snapshot, officialSnapshot(RAW.AIR, {}).snapshot);
  assert.deepEqual(at({ admission: PARTS.admission }, 'meta.fundamentalsIncomplete'), [null, 'replaced-by-admission']);
});
check('an unknown path does not pass, at the top, inside a block and inside a row; it is named', () => {
  const raw = change(RAW.AIR, r => { r.newBlock = { a: 1 }; r.meta.newField = 'x'; r.price.newField = 5; r.external.newList = []; });
  const { snapshot, empty } = officialSnapshot(raw, FULL);
  const unknown = Object.keys(empty).filter(p => empty[p] === 'unknown-path').sort();
  assert.deepEqual(unknown, ['external.newList[]', 'meta.newField', 'newBlock.a', 'price.newField']);
  assert.deepEqual(snapshot, officialSnapshot(RAW.AIR, FULL).snapshot);
});

// The shadow run of step 6 and its tests; tests/official-parts.test.js keeps them out of the chain.
const SHADOW_RUN = ['scripts/official-snapshot-shadow.js', 'scripts/official-poison-run.js', 'tests/official-parts.test.js', 'tests/official-poison.test.js', 'tests/official-scoring.test.js',
  'tests/official-fx.test.js', 'tests/sec-official-shadow.test.js']; // the last two only list the loader in their own guards
/** Files that name the loader, apart from the loader, its test, the shadow run and texts. */
const usersOf = files => [...files].filter(([f, src]) => !['lib/official-snapshot.js', 'tests/official-snapshot.test.js', 'tests/official-long-series.test.js', 'tests/sec-hedge-revenue.test.js', 'tests/sec-cash-sign.test.js', 'tests/sec-cash-scope.test.js', 'tests/sec-total-debt.test.js', 'tests/sec-calculated-gross-profit.test.js', 'tests/sec-quarter-proof.test.js', ...SHADOW_RUN].includes(f) && /official-snapshot(?:\.js)?['"`]/.test(src)).map(([f]) => f);
check('nothing in the scoring or export chain uses the loader yet', () => {
  const ls = spawnSync('git', ['ls-files', '-z', '--', '*.js', '*.mjs', '*.cjs', '*.yml', '*.json', ':!tests/fixtures', ':!external-data'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  assert.equal(ls.status, 0, 'git ls-files failed: ' + (ls.stderr || ls.error));
  const files = new Map();
  for (const f of ls.stdout.split('\0')) if (/\.(?:[mc]?js|yml)$/.test(f) || f === 'package.json') { const p = path.join(ROOT, f); if (fs.existsSync(p)) files.set(f, fs.readFileSync(p, 'utf8')); }
  for (const f of ['src/scoring/run-screener.js', 'src/scoring/snapshot.js', 'src/scoring/router.js', 'pull-yahoo.js']) assert.ok(files.has(f), f + ' was not looked at');
  assert.deepEqual(usersOf(files), []);
  // break once
  assert.deepEqual(usersOf(new Map([...files, ['src/scoring/run-screener.js', "const { officialSnapshot } = require('../../lib/official-snapshot.js');"]])), ['src/scoring/run-screener.js']);
});
const BASIS = 'not-proven-on-one-basis-with-the-newest-quarter:', IN_MARGIN = ['revenue', 'operatingIncome'];
check('margin trajectory: the window ends a year, or two or three, before the newest quarter and only on its basis', () => {
  const { marginTrajectory } = require('../src/scoring/axes.js'), close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' against ' + b);
  // Thirteen quarters: the five of the record and eight older ones made from the last of them, each with a filing of its own. A firm with a season:
  // 12 % in the quarters of the newest one, 4 % in the others, and no trend at all.
  const long = change(STATEMENTS.air, s => {
    for (const [start, end] of [['2025-03-01', '2025-05-31'], ['2024-12-01', '2025-02-28'], ['2024-09-01', '2024-11-30'], ['2024-06-01', '2024-08-31'], ['2024-03-01', '2024-05-31'], ['2023-12-01', '2024-02-29'], ['2023-09-01', '2023-11-30'], ['2023-06-01', '2023-08-31']]) {
      const q = copy(s.quarters.at(-1)); q.end = end;
      for (const c of Object.values(q)) if (c && typeof c === 'object' && c.end) Object.assign(c, { end, ...(c.start && { start }), accn: `0001104659-24-0000${s.quarters.length + 10}` });
      s.quarters.push(q);
    }
    s.quarters.forEach((q, i) => { q.operatingIncome.value = q.revenue.value * (i % 4 ? 0.04 : 0.12); for (const l of IN_MARGIN) q[l].yearAgo = 'unchanged'; });
  });
  const run = fn => { const r = officialSnapshot(RAW.AIR, { statements: change(long, fn) }), why = r.empty; return { trend: marginTrajectory(r.snapshot), snapshot: r.snapshot, kept: r.snapshot.timeseries.opIncQ.map(x => (x ? 1 : 0)).join(''), why: i => (why[`timeseries.opIncQ[${i}]`] || '').replace(BASIS, '~') }; };
  const rough = (q, l) => { q[l] = { ...q[l], value: null, derived: q[l].value, reason: 'rounding-uncertainty-too-large' }; };
  const all = run(() => {});
  assert.deepEqual([all.kept, all.why(12)], ['1111111111111', '']); close(all.trend, 0);
  for (const l of IN_MARGIN) {
    // S&P Global 2026: the newest filing prints the quarter of a year ago without the business that left.
    const moved = run(s => { s.quarters[0][l].yearAgo = 'moved'; });
    assert.deepEqual([moved.kept, moved.why(1), moved.trend], ['1000000000000', '~year-ago-moved', null], l);
    assert.ok(moved.snapshot.timeseries.revenueQ.every(x => x), 'the revenue of the quarters stays');
    assert.equal(run(s => { s.quarters[0][l].yearAgo = 'moved'; s.quarters[8].revenue.settledByNewestFiling = true; }).kept, '1000000000000', 'the earlier of the two ends decides');
    assert.equal(run(s => { s.quarters[4][l].yearAgo = 'moved'; }).kept, '1111100000000');
    for (const [state, why] of [['not-checkable', '~not-checkable'], [undefined, '~statements-without-this-check']]) { const r = run(s => { s.quarters[0][l].yearAgo = state; }); assert.deepEqual([r.kept, r.why(1)], ['1000000000000', why]); }
    const gone = run(s => { s.quarters[4][l] = { value: null, reason: 'no-direct-way' }; });
    assert.deepEqual([gone.kept, gone.why(1)], ['1000000000000', '~year-ago-quarter-empty'], l);
    // The older filings do not fit to a quarter that its own filing speaks for: the window ends at the last full year on this side of it.
    for (const [at, kept] of [[1, '1000000000000'], [6, '1111100000000'], [8, '1111111110000']]) { const r = run(s => { s.quarters[at][l].settledByNewestFiling = true; }); assert.deepEqual([r.kept, r.why(12)], [kept, '~newest-filing-disagrees-with-older-ones'], l + at); }
    const other = run(s => { delete s.quarters[4][l].line; s.quarters[4][l].concept = 'AnotherConcept'; });
    assert.deepEqual([other.kept, other.why(1)], ['1000000000000', '~year-ago-under-another-concept']);
    assert.equal(run(s => { s.quarters[4][l].concept = 'AnotherConcept'; assert.equal(s.quarters[4][l].line, '@' + l); }).kept, '1111111111111', 'the reader compared the printed line, not its name');
    // Two causes: what ended the window is named, not the rough quarter before it.
    const both = run(s => { rough(s.quarters[4], l); s.quarters[4][l].yearAgo = 'moved'; });
    assert.deepEqual([both.kept[4], both.why(8)], ['0', '~year-ago-moved'], l);
    assert.equal(run(s => { s.quarters[4][l].basis = 'not-checkable'; }).why(1), '~not-checkable');
  }
  const twice = run(s => { s.quarters[4].operatingIncome = { value: null, reason: 'restatement-conflict:two-versions-of-one-period' }; });
  assert.deepEqual([twice.kept, twice.why(4), twice.why(3)], ['1000000000000', 'statements:restatement-conflict:two-versions-of-one-period', '~year-ago-quarter-in-two-versions'], 'an own reason stays');
  // A quarter that is only too rough proves nothing against its basis, but the window cannot end at it.
  const four = run(s => rough(s.quarters[4], 'operatingIncome')), last = run(s => rough(s.quarters[12], 'operatingIncome'));
  assert.deepEqual([four.kept, last.kept, last.why(9), last.why(12)], ['1111011111111', '1111111110000', '~year-ago-quarter-gives-no-margin', 'statements:rounding-uncertainty-too-large']);
  close(four.trend, 0); close(last.trend, 0);
  assert.equal(run(s => { s.quarters[12].revenue.value = 0; }).kept, '1111111110000', 'no margin without revenue');
  // A gap or a short record must not let the window end in another season (12 % against 4 % is no trend).
  const gap = run(s => rough(s.quarters[7], 'operatingIncome')), young = run(s => { s.quarters.length = 8; }), new4 = run(s => { s.quarters.length = 4; });
  assert.deepEqual([gap.kept, young.kept, young.why(5), new4.kept], ['1111111011111', '11111000', '~no-quarter-of-a-year-ago', '1000']);
  close(gap.trend, 0); close(young.trend, 0); assert.equal(new4.trend, null);
  // Both quarters printed in one filing: a newly listed firm whose first report was a year ago.
  const one = s => { for (const l of IN_MARGIN) { s.quarters[0][l].yearAgo = 'not-checkable'; s.quarters[4][l].accn = s.quarters[0][l].accn; } };
  assert.equal(run(one).kept, '1111111111111');
  assert.equal(run(s => { one(s); s.quarters[4].revenue.derivation = 'year-minus-9M'; }).kept, '1000000000000', 'a difference of two filings is not printed in one');
  // A sale that no filing recasts, from the hand table: CareDx left a business on 2026-06-30, within the newest quarter; Rexford after its end; S&P Global shows it as discontinued.
  const of = cik => { const r = run(s => { s.cik = cik; }); return [r.kept, r.why(1)]; };
  assert.deepEqual([of('0001217234'), of('0001571283'), of('0000064040')], [['1000000000000', '~business-left-within-the-window'], ['1111111111111', ''], ['1111111111111', '']]);
  // Four rows back is not a year back.
  assert.equal(run(s => { for (const q of s.quarters.slice(4)) { const end = new Date(Date.parse(q.end) - 20 * 864e5).toISOString().slice(0, 10); q.end = end; for (const c of Object.values(q)) if (c && typeof c === 'object' && c.end) c.end = end; } }).why(1), '~no-quarter-of-a-year-ago');
  // Without a newest margin there is no trajectory; the other readers of the quarters keep them.
  const without = run(s => { s.quarters[0].revenue = { value: null, reason: 'x' }; s.quarters[0].operatingIncome.yearAgo = 'moved'; });
  assert.deepEqual([without.kept, without.trend], ['1111111111111', null]);
});
check('margin trajectory: the days of an exit, the order of the causes and a damaged cell', () => {
  const START = ['2026-07-01', '2026-04-01', '2026-01-01', '2025-10-01', '2025-07-01', '2025-04-01', '2025-01-01', '2024-10-01', '2024-07-01'], END = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31', '2024-12-31', '2024-09-30'];
  const rows = (fn = () => {}) => { const q = END.map((end, i) => ({ end, ...Object.fromEntries(IN_MARGIN.map(l => [l, { value: 1, start: START[i], end, accn: 'f' + i, concept: l, derivation: 'reported-3M', yearAgo: 'unchanged' }])) })); fn(q); return q; };
  const kept = (exits, fn) => { const w = quartersOnOneBasis(rows(fn), () => true, exits); return [w.kept, w.why]; }, exit = left => [{ kind: 'exit', left }];
  const ALL = [9, 'no-quarter-of-a-year-ago'], LEFT = 'business-left-within-the-window';
  assert.deepEqual(kept([]), ALL);
  // The oldest quarter starts on 2024-07-01, the one a year ago on 2025-07-01; the newest ends on 2026-09-30. `left` is the first day without the business.
  for (const [left, want] of [['2023-01-01', ALL], ['2024-07-01', ALL], ['2024-07-02', [5, LEFT]], ['2024-08-15', [5, LEFT]], ['2025-02-01', [5, LEFT]], ['2025-07-01', [5, LEFT]], ['2025-07-02', [1, LEFT]], ['2025-08-15', [1, LEFT]], ['2026-09-30', [1, LEFT]], ['2026-10-01', ALL]]) assert.deepEqual(kept(exit(left)), want, left);
  assert.deepEqual(kept([{ kind: 'discontinued', left: '2025-08-15' }]), ALL);
  assert.deepEqual(kept(exit('2025-08-15'), q => { q[0].revenue.yearAgo = 'moved'; }), [1, 'year-ago-moved'], 'a filing that prints the year before anew says more than the table');
  const one = q => { for (const l of IN_MARGIN) { q[0][l].yearAgo = 'not-checkable'; q[4][l].accn = q[0][l].accn; } };
  assert.deepEqual(kept([], one), ALL);
  assert.deepEqual(kept([], q => { one(q); q[0].revenue.settledByNewestFiling = true; }), [1, 'newest-filing-disagrees-with-older-ones'], 'the caution goes before the proof by one filing');
  for (const at of [0, 4]) for (const l of IN_MARGIN) assert.equal(kept([], q => { q[at][l] = null; })[0], 1, l + at);
});
check('margin trajectory from the filings on: constructed after S&P Global 2026, the same year ago unchanged, and printed anew', () => {
  // Constructed: the revenue of the third quarters (3,888, 3,443 and 3,678 million) is that of the firm, the quarters of 2026 are fitted to its nine months and margins, the rest and the filing numbers are made up.
  const { filedStatements } = require('../lib/sec-official-statements.js'), { marginTrajectory } = require('../src/scoring/axes.js'), M = 1e6;
  const QUARTER = [['2025-07-01', '2025-09-30', 3888, 1666, '2025-11-04', '0000064040-25-000201'], ['2025-10-01', '2025-12-31', 3900, 1650, '2026-02-10', '0000064040-26-000011'], ['2026-01-01', '2026-03-31', 4100, 1970, '2026-05-02', '0000064040-26-000031'],
    ['2026-04-01', '2026-06-30', 4217, 1843, '2026-08-01', '0000064040-26-000061'], ['2026-07-01', '2026-09-30', 3678, 1957, '2026-10-28', '0000064040-26-000091']];
  const run = (revenue, income) => {
    const facts = (at, again) => QUARTER.flatMap((q, i) => [{ start: q[0], end: q[1], val: q[at] * M, filed: q[4], accn: q[5], form: '10-Q' }, ...(i === 4 ? [{ start: QUARTER[0][0], end: QUARTER[0][1], val: again * M, filed: q[4], accn: q[5], form: '10-Q' }] : [])]);
    const units = rows => ({ units: { USD: rows } }), assets = QUARTER.map(q => ({ end: q[1], val: 60000 * M, filed: q[4], accn: q[5], form: '10-Q' }));
    const statements = filedStatements({ cik: 64040, entityName: 'Test', facts: { 'us-gaap': { Assets: units(assets), Revenues: units(facts(2, revenue)), OperatingIncomeLoss: units(facts(3, income)) } } }, { asOf: '2026-12-19', sic: 7320 });
    const { snapshot, empty } = officialSnapshot(RAW.AIR, { statements });
    return [marginTrajectory(snapshot), empty['timeseries.opIncQ[1]']];
  };
  const [trend, none] = run(3888, 1666);
  assert.equal(none, undefined); assert.ok(Math.abs(trend - (1957 / 3678 - 1666 / 3888)) < 1e-9, String(trend));
  assert.deepEqual(run(3443, 1770), [null, BASIS + 'year-ago-moved']);
  const [rounded, kept] = run(3888.7, 1666);
  assert.equal(kept, undefined, 'a change below 0.02 % is no other basis'); assert.ok(Number.isFinite(rounded));
  assert.deepEqual(run(3888, 1665), [null, BASIS + 'year-ago-quarter-in-two-versions'], 'the reader has two versions of the quarter and gives none');
});
check('the leaf walk of this test and the one of the class list see the same fields', () => {
  const a = new Set(), b = new Set([...leaves(RAW.AIR).keys()].map(p => p.replace(/\[\d+\]/g, '[]')));
  eachLeaf(RAW.AIR, p => a.add(p));
  assert.deepEqual([...a].sort(), [...b].sort());
});

console.log(failed ? `${failed} FAILED` : 'all green');
process.exit(failed ? 1 : 0);
