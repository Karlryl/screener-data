'use strict';
// 26.12.2026: three Korean firms whose stored quarters are not the filed ones (DART). Hanmi Science: three quarters of revenue carry the
// share of profit of associates and one gross profit is larger than the filed revenue (growth 0.22 % on a wrong base). CJ CheilJedang:
// the fourth quarter 2025 is the year minus nine months before their restatement. Daewoong: the second quarter 2026 is the parent company alone.
// CJ also carries its years 2023 and 2022 with the feed business it sold, 2025 and 2024 without it: both older years are held, each by its own row (own revision).
// Fixture: stored packets of data day 26.12.2026, cut to the cells the tests read.
const test = require('node:test'), assert = require('node:assert/strict');
const { applyFinancialCases, financialReasons, table, validateTable } = require('../lib/financial-known-cases.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const { preserveReloadHistory } = require('../lib/reload-history.js');
const axes = require('../src/scoring/axes.js');
const { buildUniverse } = require('../scripts/write-filter-universe.js');
const { fixture, NOW } = require('./stale-quarter-reload.test.js');
const stored = require('./fixtures/hand-table-korea-20261226.json');

const REVISION = '2026-12-26-korea', FIELDS = ['revenueQ', 'grossProfitQ', 'opIncQ', 'netIncomeQ'];
const HELD = { '008930.KS': ['revenueQ 2025-09-30', 'revenueQ 2025-12-31', 'revenueQ 2026-03-31', 'grossProfitQ 2025-09-30'],
  '097950.KS': ['revenueQ 2025-12-31'], '069620.KS': ['revenueQ 2026-06-30'] };
const ROWS = table.cases.filter(c => c.revision === REVISION);
const without = { ...table, cases: table.cases.filter(c => c.revision !== REVISION) };
const THREE = /Dreijahreswachstum|wachstum über drei Jahre/i;
const CHANGED = 'Umsatzwachstum über drei Jahre wird nicht gezeigt, weil der Anbieter die Jahresumsätze anders liefert als zuletzt geprüft. Sie bleiben leer, bis sie mit den Berichten der Firma verglichen sind.';
const YEARS = table.cases.filter(c => c.revision === '2026-12-26-cj-jahre'), withoutYears = { ...table, cases: table.cases.filter(c => !YEARS.includes(c)) };
const v = x => (x && typeof x === 'object' ? x.value : x);
const packet = ticker => structuredClone(stored[ticker]);
const held = (s, options) => applyFinancialCases(s, options).snapshot;
const feed = s => buildUniverse({ snapshots: [s], excluded: new Map([[s.meta.ticker, ['dup-issuer']]]), generatedAt: '2026-12-26T12:00:00.000Z' }).rows[0];
const native = (s, field, end) => Math.round(v(s.timeseries[field][s.timeseries.revenueQEnds.indexOf(end)]) / s.meta.fxRateApplied);

test('the named cells are empty with their reason, every other cell stays; without the rows the wrong values show', () => {
  assert.equal(ROWS.length, 6);
  assert.ok(ROWS.every(c => c.replacementValue === null && c.currency === 'KRW' && c.sources.every(s => s.url.startsWith('https://dart.fss.or.kr/'))));
  for (const [ticker, cells] of Object.entries(HELD)) {
    const raw = packet(ticker), s = held(packet(ticker)), open = held(packet(ticker), { table: without }), empty = [];
    for (const f of FIELDS) raw.timeseries[f].forEach((cell, i) => {
      const end = raw.timeseries.revenueQEnds[i], now = v(s.timeseries[f][i]);
      assert.equal(v(open.timeseries[f][i]) ?? null, v(cell) ?? null, `${ticker} ${f} ${end}: the guard is the row itself`);
      if (now == null && v(cell) != null) empty.push(`${f} ${end}`); else assert.equal(now ?? null, v(cell) ?? null, `${ticker} ${f} ${end}`);
    });
    assert.deepEqual(empty.sort(), cells.slice().sort(), ticker);
    assert.deepEqual(held(packet(ticker), { table: withoutYears }).annual, raw.annual, ticker + ': the quarter rows leave the years alone');
    if (ticker !== '097950.KS') assert.deepEqual(s.annual, raw.annual, ticker + ': the years stay');
    for (const c of ROWS.filter(x => x.ticker === ticker)) {
      assert.equal(native(raw, c.field, c.period), c.expectedBadValue, c.caseId);
      assert.ok(financialReasons(s).includes(c.reason), c.caseId);
      assert.ok(c.reason.includes(c.period.split('-').reverse().join('.')), 'the text names its own quarter');
    }
  }
});

test('the wrong values are explained by the filed figures', () => {
  const bad = (t, f, p) => ROWS.find(c => c.ticker === t && c.field === f && c.period === p).expectedBadValue;
  const near = (a, b) => assert.ok(Math.abs(a - b) < 10, `${a} against ${b}`);
  near(bad('008930.KS', 'revenueQ', '2025-09-30'), 342511980369 + 19585684450);
  near(bad('008930.KS', 'revenueQ', '2026-03-31'), 353702972178 + 21918309750);
  near(bad('008930.KS', 'revenueQ', '2025-12-31'), 1356957532846 - 1012931165519 - 58355943810);
  assert.ok(bad('008930.KS', 'grossProfitQ', '2025-09-30') > 342511980369, 'gross profit above the filed revenue');
  assert.equal(bad('097950.KS', 'revenueQ', '2025-12-31'), (27342589100 - 21885146934) * 1000);
  assert.equal(Math.round(400195393558 / 1e6) * 1e6, bad('069620.KS', 'revenueQ', '2026-06-30'));
});

test('Hanmi grows by the filed years, 5.73 instead of 0.22 percent; CJ and Daewoong keep what they showed', () => {
  assert.equal(feed(held(packet('008930.KS'), { table: without })).g, 0.22);
  assert.equal(feed(held(packet('008930.KS'))).g, 5.73);
  const leg = revGrowthLeg(held(packet('008930.KS')));
  assert.deepEqual([leg.periodEnd, leg.priorPeriodEnd], ['2025-12-31', '2024-12-31']);
  for (const [ticker, g] of [['097950.KS', 7.01], ['069620.KS', undefined]]) for (const options of [undefined, { table: without }]) {
    assert.equal(feed(held(packet(ticker), options)).g, g, ticker);
  }
});

test('CJ: the years up to 2023 count the feed business it sold, so three-year growth and acceleration are empty and the filter says why', () => {
  assert.equal(YEARS.length, 2);
  const [c, older] = YEARS, years = s => s.annual.annualRev.map(x => (v(x) == null ? null : Math.round(v(x) / s.meta.fxRateApplied / 1e3)));
  assert.deepEqual([c.field, c.period, c.index, c.expectedBadValue, c.replacementValue], ['annualRev', '2023-12-31', 2, 29023472909000, null]);
  assert.deepEqual([older.field, older.period, older.index, older.expectedBadValue, older.replacementValue], ['annualRev', '2022-12-31', 3, 30079513121000, null]);
  assert.deepEqual([older.reason, older.listingAliases], [c.reason, c.listingAliases], 'one sentence for both years, so the filter shows it once');
  for (const ticker of ['097950.KS', '097955.KS']) {
    const raw = () => { const s = packet('097950.KS'); s.meta.ticker = ticker; return s; };
    const s = held(raw()), open = held(raw(), { table: withoutYears });
    assert.deepEqual(years(s), [27342589100, 27239748024, null, null], ticker);
    assert.equal(s.annual.annualRev[3].financialCorrection.caseId, older.caseId, '2022 is held by its own row');
    for (const f of ['annualGP', 'annualOpInc', 'annualNetIncome']) assert.deepEqual(s.annual[f], raw().annual[f], f + ' stays');
    const row = feed(s), before = feed(open);
    assert.equal(row.g3, undefined);
    assert.equal(row.aus.filter(a => a === c.reason).length, 1, 'the sentence stands once');
    assert.equal(axes.revAcceleration(s), null);
    // The margin part of gross-profit growth compares 2025 with 2024 instead of 2022.
    assert.ok(Math.abs(axes.gpGrowth(s) - (5908032721 / 6154591268 - 1 + 5908032721 / 27342589100 - 6154591268 / 27239748024)) < 1e-6);
    // Break case: without the row both scopes are mixed again and no sentence explains anything.
    assert.equal(before.g3, -3.13);
    assert.ok(Math.abs(axes.revAcceleration(open) - 0.06523) < 1e-5);
    assert.ok(!before.aus.includes(c.reason));
    // Nothing else in the row moves, one-year growth included.
    assert.equal(row.g, 7.01);
    const { g3, ...rest } = before;
    assert.deepEqual({ ...row, aus: row.aus.filter(a => a !== c.reason) }, rest);
  }
});

test('CJ: each held year stands on its own, so no gap, shift or change in the vendor years brings the mixed growth back', async () => {
  // Blind reading of 28.12.2026: with 2023 empty at the vendor the 2022 figure came back and three-year growth read -3.13 without a reason.
  const raw = packet('097950.KS'), [r25, r24, r23, r22] = raw.annual.annualRev, reason = YEARS[0].reason;
  const at = (ends, rows) => { const s = packet('097950.KS'); s.annual.annualRevEnds = ends && ends.map(y => (y.length === 4 ? y + '-12-31' : y)); s.annual.annualRev = rows; return s; };
  const r26 = { value: v(r25) * 1.02 }, other = { value: v(r22) * 0.92 };
  // name, vendor years, vendor values, years left open, does the filter name the reason of the row (otherwise: the vendor series has changed)
  for (const [name, ends, rows, open, says] of [
    ['2023 empty', ['2025', '2024', '2023', '2022'], [r25, r24, null, r22], 2, true],
    ['2022 empty', ['2025', '2024', '2023', '2022'], [r25, r24, r23, null], 2, true],
    ['2023 not listed at all', ['2025', '2024', '2022'], [r25, r24, r22], 2, true],
    ['only 2022', ['2022'], [r22], 0, true],
    ['new year 2026, 2023 delivered', ['2026', '2025', '2024', '2023'], [r26, r25, r24, r23], 3, true],
    ['new year 2026, 2023 empty', ['2026', '2025', '2024', '2023'], [r26, r25, r24, null], 3, true],
    ['new year 2026, five years, 2023 empty', ['2026', '2025', '2024', '2023', '2022'], [r26, r25, r24, null, r22], 3, true],
    ['2022 changed, 2023 empty: the whole series is held', ['2025', '2024', '2023', '2022'], [r25, r24, null, other], 0, false],
    ['2022 changed, 2023 delivered: the whole series is held', ['2025', '2024', '2023', '2022'], [r25, r24, r23, other], 0, false],
    ['no dates, 2023 empty', undefined, [r25, r24, null, r22], 2, true],
    ['no dates, moved by a new year, 2023 empty: the whole series is held', undefined, [r26, r25, r24, null, r22], 0, false],
  ]) {
    const s = held(at(ends, rows)), row = feed(s);
    assert.equal(row.g3, undefined, name);
    assert.equal(s.annual.annualRev.filter(x => v(x) != null).length, open, name);
    assert.ok(!s.annual.annualRev.some(x => v(x) != null && [v(r23), v(r22), v(other)].includes(v(x))), name + ': no year with the feed business is left');
    assert.deepEqual(row.aus.filter(a => THREE.test(a)), [says ? reason : CHANGED], name);
  }
  // The same gap through a real full pull on top of the stored, already held packet.
  const native = x => (v(x) == null ? null : Math.round(v(x) / raw.meta.fxRateApplied)), q = raw.timeseries;
  const annual = raw.annual.annualRevEnds.map((date, i) => ({ date, ...(i === 2 ? {} : { totalRevenue: native(raw.annual.annualRev[i]), operatingRevenue: native(raw.annual.annualRev[i]) }),
    grossProfit: native(raw.annual.annualGP[i]), operatingIncome: native(raw.annual.annualOpInc[i]), netIncome: native(raw.annual.annualNetIncome[i]) })).reverse();
  const quarterlyRows = q.revenueQEnds.map((date, i) => ({ date, totalRevenue: native(q.revenueQ[i]), operatingRevenue: native(q.revenueQ[i]), grossProfit: native(q.grossProfitQ[i]),
    operatingIncome: native(q.opIncQ[i]), netIncome: native(q.netIncomeQ[i]) })).reverse();
  const answer = { price: { currency: 'KRW', regularMarketPrice: 185300, marketCap: 3e12 }, financialData: { financialCurrency: 'KRW', totalRevenue: 28e12 }, quoteType: { quoteType: 'EQUITY' },
    summaryProfile: { sector: 'Consumer Defensive', industry: 'Packaged Foods' } };
  const old = rows => rows.filter(x => x.date < '2024'), day = (x, d) => { x.date = d; };
  for (const [name, change, open, says] of [
    ['2023 empty', () => {}, [true, true, false, false], reason],
    ['2023 empty, 2022 dated 30.12.', rows => day(old(rows)[0], '2022-12-30'), [false, false, false, false], CHANGED],
    ['both delivered, both dated 30.12.', rows => { for (const x of old(rows)) day(x, x.date.slice(0, 8) + '30'); old(rows)[1].totalRevenue = old(rows)[1].operatingRevenue = native(r23); }, [false, false, false, false], CHANGED],
    ['2023 empty, 2022 dated 31.01.2023', rows => day(old(rows)[0], '2023-01-31'), [false, false, false, false], CHANGED],
    ['2023 empty, 2022 changed', rows => { old(rows)[0].totalRevenue = old(rows)[0].operatingRevenue = 28000000000000; }, [false, false, false, false], CHANGED],
  ]) for (const ticker of ['097950.KS', '097955.KS']) {
    const before = packet('097950.KS'), rows = structuredClone(annual); before.meta.ticker = ticker; change(rows);
    const f = fixture({ snapshots: [held(before)], manual: [ticker], now: Date.parse('2027-01-02T03:00:00Z'), quarterlyRows, annualResponses: { financials: rows, 'cash-flow': [], 'balance-sheet': [] },
      summaryResponse: answer });
    const manifest = await f.run(), s = held(f.stored(ticker)), row = feed(s), label = ticker + ' ' + name;
    assert.deepEqual([manifest.n_ok, manifest.n_failed, manifest.n_full_period_regression_blocked], [1, 0, 0], label + ': the pull went through');
    assert.deepEqual(s.annual.annualRevEnds, rows.map(x => x.date).reverse(), label);
    assert.deepEqual(s.annual.annualRev.map(x => v(x) != null), open, label);
    assert.deepEqual([row.g, row.g3], [7.01, undefined], label);
    assert.deepEqual(row.aus.filter(a => THREE.test(a)), [says], label);
    // The hold ends by itself once the vendor sends the checked series again.
    const next = fixture({ snapshots: [f.stored(ticker)], manual: [ticker], now: Date.parse('2027-01-03T03:00:00Z'), quarterlyRows, summaryResponse: answer,
      annualResponses: { financials: annual.map(x => ({ ...x, ...(x.date === '2023-12-31' ? { totalRevenue: native(r23), operatingRevenue: native(r23) } : {}) })), 'cash-flow': [], 'balance-sheet': [] } });
    await next.run();
    const back = held(next.stored(ticker));
    assert.deepEqual(back.annual.annualRev.map(x => v(x) != null), [true, true, false, false], label + ', then the checked series');
    assert.deepEqual(feed(back).aus.filter(a => THREE.test(a)), [reason], label + ', then the checked series');
  }
});

test('CJ: whatever the vendor does to the two held years, no three-year growth rests on them and exactly one sentence says why', () => {
  const raw = packet('097950.KS'), [r25, r24, r23, r22] = raw.annual.annualRev, held3 = [v(r23), v(r22)];
  const shift = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
  // What the vendor sends for one of the two years: a list of [end, value].
  const states = (day, r) => ({ empty: [[day, null]], 'not listed': [], exact: [[day, r]], twice: [[day, r], [day, r]], changed: [[day, { value: v(r) * 0.92 }]],
    'changed, dated the day before': [[shift(day, -1), { value: v(r) * 0.92 }]], 'a year early': [[shift(day, -365), r]], 'a year late': [[shift(day, 366), r]],
    ...Object.fromEntries([...Array(63).keys()].map(i => i - 31).filter(Boolean).map(n => [`${n} days`, [[shift(day, n), r]]])) });
  const S23 = states('2023-12-31', r23), S22 = states('2022-12-31', r22), plain = ['empty', 'not listed', 'exact', 'twice', 'changed', '-31 days', '-1 days', '1 days', '31 days'];
  const pairs = Object.keys(S23).flatMap(a => Object.keys(S22).filter(b => plain.includes(a) || plain.includes(b) || a === b).map(b => [a, b]));
  let n = 0;
  for (const ticker of ['097950.KS', '097955.KS']) for (const year26 of [false, true]) for (const order of ['newest first', 'reversed', 'as sent']) for (const [a, b] of pairs) {
    const cells = [...(year26 ? [['2026-12-31', { value: v(r25) * 1.02 }]] : []), ['2025-12-31', r25], ['2024-12-31', r24], ...S23[a], ...S22[b]];
    if (order === 'newest first') cells.sort((x, y) => (x[0] < y[0] ? 1 : x[0] > y[0] ? -1 : 0));
    if (order === 'reversed') cells.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
    const s = packet('097950.KS'), label = `${ticker}, 2026 ${year26}, ${order}, 2023 ${a}, 2022 ${b}`;
    s.meta.ticker = ticker; s.annual.annualRevEnds = cells.map(x => x[0]); s.annual.annualRev = cells.map(x => x[1]);
    // Read twice: the pull stores the held series, the export applies the table again.
    const out = held(held(s)), row = feed(out), fits = order !== 'reversed' && [a, b].every(x => ['empty', 'not listed', 'exact'].includes(x));
    assert.equal(row.g3, undefined, label);
    assert.ok(!out.annual.annualRev.some(x => held3.includes(v(x))), label + ': a held amount is open');
    assert.deepEqual(row.aus.filter(x => THREE.test(x)), [fits ? YEARS[0].reason : CHANGED], label);
    assert.equal(out.annual.annualRev.filter(x => v(x) != null).length, fits ? (year26 ? 3 : 2) : 0, label);
    assert.equal(row.g, fits && year26 ? 2 : 7.01, label + ': one-year growth rests on the quarters, or on 2026 against 2025');
    n++;
  }
  assert.ok(n > 10000, `${n} combinations`);
  // The newer years disturbed as well, a year 2021 behind them (annual report 2023: 26,289,227,767, feed business included), another currency, missing dates.
  const r21 = { value: 26289227767000 * raw.meta.fxRateApplied }, usual = ['empty', 'not listed', 'exact', '-1 days', 'changed'];
  const S25 = states('2025-12-31', r25), S24 = states('2024-12-31', r24);
  let m = 0;
  for (const ticker of ['097950.KS', '097955.KS']) for (const z of [...plain, 'a year early', 'a year late']) for (const [x25, x24] of [[z, 'exact'], ['exact', z], [z, z]]) for (const a of usual) for (const b of usual) for (const tail of [[], [['2021-12-31', r21]]]) {
    const cells = [...S25[x25], ...S24[x24], ...S23[a], ...S22[b], ...tail], s = packet('097950.KS'), label = `${ticker}, 2025 ${x25}, 2024 ${x24}, 2023 ${a}, 2022 ${b}, 2021 ${tail.length}`;
    if (!cells.length) continue;
    s.meta.ticker = ticker; s.annual.annualRevEnds = cells.map(x => x[0]); s.annual.annualRev = cells.map(x => x[1]);
    const out = held(held(s)), row = feed(out);
    assert.equal(row.g3, undefined, label);
    assert.ok(!out.annual.annualRev.some(x => [...held3, v(r21)].includes(v(x))), label + ': a year with the feed business is open');
    assert.equal(row.aus.filter(x => THREE.test(x)).length, 1, label);
    m++;
  }
  assert.ok(m > 3000, `${m} combinations with the newer years`);
  for (const [name, change] of [['another currency', s => { s.meta.reportingCurrencyOriginal = 'USD'; }], ['failed conversion', s => { s.meta.fxConversionFailed = true; }],
    ['one year without a date', s => { s.annual.annualRevEnds[3] = null; }], ['fewer dates than years', s => { s.annual.annualRevEnds.pop(); }], ['no dates', s => { delete s.annual.annualRevEnds; }]]) {
    for (const gone of [false, true]) {
      const s = packet('097950.KS'); if (gone) s.annual.annualRev[2] = null; change(s);
      const out = held(held(s)), row = feed(out);
      assert.equal(row.g3, undefined, name);
      assert.ok(!out.annual.annualRev.some(x => held3.includes(v(x))), name);
      assert.equal(row.aus.filter(x => THREE.test(x)).length, 1, name);
    }
  }
  // Once the window has left the break nothing is held, with or without the old years behind it.
  for (const tail of [[], [['2023-12-31', r23]], [['2023-12-31', null], ['2022-12-31', r22]]]) {
    const s = packet('097950.KS'), cells = [['2027-12-31', { value: v(r24) * 1.331 }], ['2026-12-31', { value: v(r25) * 1.02 }], ['2025-12-31', r25], ['2024-12-31', r24], ...tail];
    s.annual.annualRevEnds = cells.map(x => x[0]); s.annual.annualRev = cells.map(x => x[1]);
    const row = feed(held(s));
    assert.equal(row.g3, 10); assert.ok(!row.aus.some(x => THREE.test(x)));
    assert.deepEqual(held(s).annual.annualRev.map(x => v(x) != null), cells.map((_, i) => i < 4));
  }
});

test('scopeBreak: only the two CJ rows ask for it, and the table refuses it elsewhere', () => {
  assert.deepEqual(table.cases.filter(c => 'scopeBreak' in c).map(c => c.caseId), YEARS.map(c => c.caseId));
  const bad = change => { const t = structuredClone(table); change(t.cases.filter(c => c.revision === '2026-12-26-cj-jahre'), t.cases); return () => validateTable(t); };
  assert.throws(bad(([a]) => { a.scopeBreak = 'yes'; }), /Invalid scopeBreak/);
  assert.throws(bad(([a]) => { delete a.scopeBreak; }), /Invalid scopeBreak/);
  assert.throws(bad((_, all) => { all.find(c => c.field === 'revenueQ' && c.replacementValue === null).scopeBreak = true; }), /Invalid scopeBreak/);
});

test('the filter adds only annual reasons that speak of three-year growth, and none for a quarantined packet', () => {
  const [c] = YEARS, s = held(packet('097950.KS'));
  s.meta.ticker = 'TEST.KS'; // a listing without scopeBreak rows: the sentence comes from the cell
  assert.equal(feed(s).aus.filter(a => a === c.reason).length, 1);
  const other = structuredClone(s);
  for (const x of other.annual.annualRev) for (const k of ['financialMissing', 'financialCorrection']) if (x[k]) x[k].reason = 'Jahresumsatz fehlt: Das Jahr 2023 steht auf einer anderen Grundlage.';
  assert.deepEqual([feed(other).g3, feed(other).aus], [undefined, feed(s).aus.filter(a => a !== c.reason)]);
  const quarantined = structuredClone(s); quarantined.meta.financialDataIssue = { reason: 'Testfall' };
  assert.ok(!feed(quarantined).aus.includes(c.reason));
  // The listings whose sentence the filter shows today; a new row that names three-year growth has to be added here on purpose.
  const shown = table.cases.filter(x => x.field === 'annualRev' && x.replacementValue === null && /Dreijahreswachstum|wachstum über drei Jahre/i.test(x.reason));
  assert.deepEqual([...new Set(shown.flatMap(x => [x.ticker, ...(x.listingAliases || [])]))].sort(), ['097950.KS', '097955.KS', '7672.HK', '9917.HK', 'CMPGF', 'COV.PA', 'COVI.VI', 'CPG.L', 'XGR2.DE']);
});

test('the preferred share of CJ carries the same packet and the same hold', () => {
  const s = packet('097950.KS'); s.meta.ticker = '097955.KS';
  assert.equal(v(held(s).timeseries.revenueQ[3]), null);
});

test('no pull path puts a held value back: history refill, then two full pulls with the wrong value still delivered', async () => {
  for (const [ticker, cells] of Object.entries(HELD)) {
    const next = held(packet(ticker));
    preserveReloadHistory(next, packet(ticker));
    for (const c of cells) { const [f, end] = c.split(' '); assert.equal(v(next.timeseries[f][next.timeseries.revenueQEnds.indexOf(end)]), null, `${ticker} ${c}`); }
  }
  const TICKER = '069620.KS', raw = packet(TICKER), fx = raw.meta.fxRateApplied, q = raw.timeseries, n = x => (v(x) == null ? null : Math.round(v(x) / fx));
  const quarterlyRows = [...q.revenueQEnds.map((date, i) => ({ date, totalRevenue: n(q.revenueQ[i]), operatingRevenue: n(q.revenueQ[i]), netIncome: n(q.netIncomeQ[i]) })).reverse(),
    { date: '2026-12-31', totalRevenue: 450e9, operatingRevenue: 450e9, netIncome: 2e10 }];
  const annual = [2024, 2025].map(y => ({ date: y + '-12-31', totalRevenue: 1.5e12, operatingRevenue: 1.5e12, grossProfit: 8e11, operatingIncome: 1.9e11, netIncome: 1.9e11 }));
  let s = raw;
  for (const day of [0, 1]) {
    const f = fixture({ snapshots: [s], manual: [TICKER], now: NOW + 144 * 864e5 + day * 864e5, quarterlyRows, annualResponses: { financials: annual, 'cash-flow': [], 'balance-sheet': [] },
      summaryResponse: { price: { currency: 'KRW', regularMarketPrice: 150000, marketCap: 1.7e12 }, financialData: { financialCurrency: 'KRW' }, quoteType: { quoteType: 'EQUITY' },
        summaryProfile: { sector: 'Healthcare', industry: 'Drug Manufacturers' } } });
    await f.run(); s = f.stored(TICKER);
    assert.deepEqual(s.timeseries.revenueQEnds, ['2026-12-31', '2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31'], 'the new quarter arrives');
    assert.deepEqual(s.timeseries.revenueQ.map(x => v(x) == null), [false, false, true, false, false]);
  }
});
