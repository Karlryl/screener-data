'use strict';
// Run standalone: node tests/official-scoring.test.js (exit 0 green, 1 red).
// The two rules of the scoring that act on official records only (lib/official-record.js): a proven lower bound stands in for a
// missing market value as proof of the size floor and nowhere else (W17 plan 4.3), and the newest year decides.
// Part A goes through the readers of marketCap in the table of finding P2-6, one check each.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
process.env.RUN_DATE_UTC = '2026-12-19'; // the scoring takes the data day from here when it loads
const { assemble, atNoon } = require('../scripts/official-snapshot-shadow.js');
const { STAMP, boundProof, officialSeries } = require('../lib/official-record.js');
const { officialSnapshot } = require('../lib/official-snapshot.js');
const { sizeEvidence } = require('../lib/official-size.js');
const S = require('../src/scoring/score.js');
const { norm, NEWEST_YEAR_DECIDES, FIELD_REGISTRY } = require('../src/scoring/snapshot.js');
const { evaluateLamps } = require('../src/scoring/lamps.js');
const { profitTierOf } = require('../src/scoring/profit-tier.js');
const formulas = require('../src/scoring/formulas/index.js');
const { smallcapRoute } = require('../src/scoring/smallcap-route.js');
const { route } = require('../src/scoring/router.js');
const { buildCalibMatrix } = require('../src/scoring/calibrate.js');
const { gradeSnapshot } = require('../methods/data-quality.js');

const F = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures/official-poison/firms.json.gz'))));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'official-scoring-'));
const put = (name, value) => { const f = path.join(TMP, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, value); };
put('size/listings.json', JSON.stringify(F.size)); put('dates/listings.json', JSON.stringify(F.dates)); put('admission/listings.json', JSON.stringify(F.admission)); put('admission/report.json', JSON.stringify({ asOf: F.asOf }));
// The stored statements are older than the sign of the twelve months: a firm whose amount of them is known gets the sign that amount has.
for (const { derived, quarters } of F.statements) {
  const t = derived?.ttm, v = t?.freeCashFlow?.value, c = quarters?.[0]?.operatingCashFlow;
  if (v) derived.freeCashFlowSign = { value: Math.sign(v), atMost: v, atLeast: v, cash: t.operatingCashFlow.value, start: t.freeCashFlow.start, end: t.freeCashFlow.end, unit: t.freeCashFlow.unit, accn: c.accn, form: c.form, filed: c.filed, concept: 'x', derivation: 'sign-only' };
}
put('ciks.json', JSON.stringify(F.ciks)); put('statements/statements.ndjson.gz', zlib.gzipSync(F.statements.map((s) => JSON.stringify(s)).join('\n')));

let failed = 0;
const check = (name, fn) => { try { atNoon(F.asOf, fn); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.stack).slice(0, 700)); } };
const change = (s, fn) => { const c = structuredClone(s); fn(c); return c; };
// These records are older than the year pairs of the cycle deduction, too. Without any pair the rank of a firm stays open (tests/scoring/compared-years.test.js);
// here every firm gets a whole chain of even years, so each check below looks at its own rule.
const steady = (s) => { if (s.yearPairs?.ends?.length) return s; const ends = (s.annual?.annualRevEnds || []).filter(Boolean), of = (v) => ends.slice(1).map(() => v); s.yearPairs = { ends, revenueChange: of(1), signNewer: of(1), signOlder: of(1), noOperatingIncome: of(false), withoutPair: [] }; return s; };

(async () => {
  const { records } = await assemble({ statements: path.join(TMP, 'statements'), dates: path.join(TMP, 'dates'), size: path.join(TMP, 'size'), admission: path.join(TMP, 'admission'), ciks: path.join(TMP, 'ciks.json'), asOf: F.asOf, rawOf: (t) => F.raw[t] || null });
  for (const r of records) if (r.snapshot) steady(r.snapshot);
  const of = (t) => records.find((r) => r.ticker === t).snapshot, all = records.filter((r) => r.admitted).map((r) => r.snapshot);
  const score = (snaps, opts = {}) => S.scoreUniverse(snaps, formulas, opts), rowOf = (snaps, t, opts) => score(snaps, opts).find((r) => r.ticker === t);
  const withBound = (usd) => change(of('AMD'), (s) => { s.marketCapLowerBound.value = usd; });
  const AMD = of('AMD'), low = withBound(5e8), full = change(AMD, (s) => { delete s.marketCapLowerBound; s.marketCap.value = 9e11; s.marketCap.source = 'x'; });
  const suspects = (s, action = 'route') => S.isDataSuspect(s, [], action);
  // Accenture's record with the count tied to the listed class, as the cover prints it (lib/sec-cover-own-shares.js).
  const tiedAcn = () => { const r = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/official-size/listings.json'))).find((x) => x.ticker === 'ACN'); r.classes[0].classProof = 'class-tagged-with-the-count'; return r; };

  // The cases plan 4.3 asks for.
  check('above the floor: scored, and every figure that depends on the market value stays empty', () => {
    assert.equal(AMD.marketCap.value, null); assert.equal(boundProof(AMD), 'proven');
    const results = score(all), e = results.find((r) => r.ticker === 'AMD');
    assert.ok(Number.isFinite(e.score));
    assert.deepEqual([e.marketCap, e.mcapBand, e.mcapKlasse], [null, null, null]);
    assert.deepEqual(Object.keys(e.marketCapLowerBound), ['value', 'currency', 'priceDay', 'countDay']);
    for (const f of ['enterpriseValue', 'priceSales', 'pe', 'enterpriseToRevenue', 'enterpriseToEbitda']) assert.equal(AMD.metrics[f]?.value ?? null, null, f);
    const ranked = S.produceRankings(results, { topN: 50, overviewFull: true }), rows = JSON.stringify(ranked).match(/"marketCapLowerBound"/g);
    assert.ok(rows.length >= 2, 'the board rows do not name the bound');
    // A row with a market value looks as before.
    assert.ok(!('marketCapLowerBound' in results.find((r) => r.ticker === 'AAPL')));
  });
  check('below the floor: size not proven, never too small, on the survival track too', () => {
    assert.equal(boundProof(low), 'not-proven');
    assert.deepEqual([rowOf([low], 'AMD').action, rowOf([low], 'AMD').reason], ['exclude', 'size-not-proven']);
    assert.ok(suspects(low, 'survival'));
    assert.equal(rowOf([change(low, (s) => { s.annual.annualRev = s.annual.annualRev.map(() => ({ value: 0 })); s.timeseries.revenueQ = s.timeseries.revenueQ.map(() => ({ value: 0 })); })], 'AMD').reason, 'size-not-proven');
  });
  check('no market value and no bound: left out as before', () => {
    const none = change(AMD, (s) => { delete s.marketCapLowerBound; });
    assert.equal(boundProof(none), 'none'); assert.equal(rowOf([none], 'AMD').reason, 'data-suspect');
    const mark = change(AMD, (s) => { s.marketCap.missing = true; }); // the pull's mark of a missing size
    assert.ok(!suspects(mark) && !suspects(mark, 'survival')); assert.ok(suspects(change(none, (s) => { s.marketCap.missing = true; }), 'survival'));
  });
  check('the value of the listed shares beside further claims proves no size and moves no score, rank or route', () => {
    const part = { value: 9e11, currency: 'USD', label: 'Wert der notierten Aktien', shares: 5e9, priceDay: '2026-12-18', countDay: '2026-11-01' }, beside = (s) => change(s, (c) => { c.listedSharesValue = part; });
    const none = change(AMD, (s) => { delete s.marketCapLowerBound; }), bare = (rows) => JSON.stringify(rows.map(({ snapshot, ...r }) => r));
    assert.equal(boundProof(beside(none)), 'none'); assert.equal(rowOf([beside(none)], 'AMD').reason, 'data-suspect'); assert.equal(boundProof(beside(low)), 'not-proven');
    for (const s of [none, low, AMD]) assert.deepEqual(smallcapRoute(beside(s)), smallcapRoute(s));
    assert.equal(bare(score(all.map((s) => (s === AMD ? beside(s) : s)))), bare(score(all)));
  });
  check('the bound counts in US dollars only, and a market value makes it needless', () => {
    assert.equal(boundProof(change(AMD, (s) => { s.marketCapLowerBound.currency = 'EUR'; })), 'not-proven');
    const both = change(AMD, (s) => { s.marketCap.value = 9e11; }); assert.ok(both.marketCapLowerBound); assert.equal(boundProof(both), 'none');
  });
  check('a proven bound also passes the last size check: twelve months of revenue missing, the year there', () => {
    const noTtm = change(AMD, (s) => { s.metrics.revenueTTM = { value: null }; });
    assert.equal(gradeSnapshot(noTtm).grade, 'D'); assert.equal(suspects(noTtm), false);
    assert.equal(suspects(change(noTtm, (s) => { delete s.marketCapLowerBound; })), true);
  });
  check('a bound that proves nothing is not shown on the row', () => {
    assert.ok('marketCapLowerBound' in rowOf([AMD], 'AMD')); assert.ok(!('marketCapLowerBound' in rowOf([low], 'AMD')));
  });
  check('beside a refused market value the loader writes no bound', () => {
    const row = tiedAcn(), size = sizeEvidence(row, { asOf: F.asOf });
    const build = (marketCap) => officialSnapshot(F.raw.ACN, { size: { ...size, marketCap }, listing: { ticker: 'ACN', cik: row.cik, source: 'SEC company_tickers.json', asOf: F.asOf } }).snapshot;
    assert.ok(build(size.marketCap).marketCapLowerBound);
    const refused = build({ ...size.marketCap, value: 1e11, currency: 'EUR' });
    assert.deepEqual([refused.marketCap.value, refused.marketCapLowerBound], [null, undefined]);
  });
  check('the upper limit of the small caps is never proven by a bound', () => {
    assert.deepEqual(smallcapRoute(low), { action: 'exclude', reason: 'smallcap-upper-limit-not-proven' });
    assert.deepEqual(smallcapRoute(AMD), { action: 'exclude', reason: 'smallcap-mcap-out-of-band' });
    assert.equal(smallcapRoute(change(full, (s) => { s.marketCap.value = 5e8; })).action, 'route');
  });
  check('a changed price moves the bound and nothing in the score', () => {
    const a = score(all), b = score(all.map((s) => (s === AMD ? withBound(AMD.marketCapLowerBound.value / 3) : s)));
    const bare = (rows) => JSON.stringify(rows.map(({ snapshot, marketCapLowerBound, ...r }) => r));
    assert.equal(bare(a), bare(b)); assert.notEqual(JSON.stringify(a.map((r) => r.marketCapLowerBound)), JSON.stringify(b.map((r) => r.marketCapLowerBound)));
  });
  check('a corporate action after the count leaves no bound, so the firm stays out', () => {
    const acn = tiedAcn();
    const build = (row) => officialSnapshot(F.raw.ACN, { size: sizeEvidence(row, { asOf: F.asOf }), listing: { ticker: 'ACN', cik: acn.cik, source: 'SEC company_tickers.json', asOf: F.asOf } }).snapshot;
    assert.equal(boundProof(build(acn)), 'proven');
    const after = build({ ...acn, reason: 'corporate-action-after-count:split-in-8-K' });
    assert.deepEqual([after.marketCap.value, after.marketCapLowerBound, boundProof(after)], [null, undefined, 'none']);
  });
  check('a rounded share count: the low end decides at the floor', () => {
    // 100 million shares printed in round tens of millions: at least 95 million. 800 million USD needs 8.43 USD, not 8.
    const at = (price) => boundProof(change(AMD, (s) => { const b = s.marketCapLowerBound; b.classes[0].count = 1e8; b.classes[0].countLow = 9.5e7; b.classes[0].price = price; b.value = 9.5e7 * price; }));
    assert.deepEqual([at(8.1), at(8.5)], ['not-proven', 'proven']);
  });
  check('two classes of one firm: the ticker decides, never a market value, a bound or its amount (third round, B)', () => {
    const leg = (s, ticker, usd) => change(s, (c) => { c.meta.ticker = ticker; c.identifier.value = ticker; c.meta.name = 'Advanced Example Inc'; if (usd) c.marketCapLowerBound.value = usd; });
    const won = (...snaps) => score(snaps).find((r) => r.reason !== 'dup-issuer').ticker, key = (a, b) => S.issuerDedupDecision({ ticker: a.meta.ticker, snapshot: a }, { ticker: b.meta.ticker, snapshot: b }).key;
    const a = leg(AMD, 'AMDA', 1e12), b = leg(AMD, 'AMDB', 9e12), c = leg(full, 'AMDC');
    assert.equal(won(a, b), 'AMDA'); assert.equal(won(b, a), 'AMDA'); assert.equal(key(a, b), 'ticker');
    assert.equal(won(a, c), 'AMDA'); assert.equal(won(c, b, a), 'AMDA'); assert.equal(key(a, c), 'ticker');
    assert.equal(key(c, leg(full, 'AMDD')), 'ticker'); assert.equal(won(leg(full, 'AMDB'), a), 'AMDA'); assert.equal(won(leg(full, 'AMDA'), b), 'AMDA');
  });

  // The other readers of the P2-6 table.
  check('data quality: the floor is answered by the bound, the market value stays on the list of missing fields', () => {
    const g = gradeSnapshot(AMD), n = gradeSnapshot(change(AMD, (s) => { delete s.marketCapLowerBound; })), f = gradeSnapshot(full);
    assert.deepEqual([g.criticalMissing, g.sizeBasis, g.missingFields.includes('marketCap')], [false, 'lower-bound', true]);
    assert.deepEqual([n.criticalMissing, n.grade], [true, 'D']); assert.equal(g.nanRatio, n.nanRatio); assert.ok(f.nanRatio < g.nanRatio && !('sizeBasis' in f));
    assert.equal(gradeSnapshot(low).criticalMissing, true);
  });
  check('size guards: a bound under the floor is no measured value under the floor', () => {
    const { correctedBelowFloor } = require('../lib/market-cap-guard.js'), { smallcapCapStatus } = require('../lib/size-exits.js');
    const marked = change(low, (s) => { s.marketCap.source = 'class-sum'; });
    assert.equal(correctedBelowFloor(marked), false); assert.notEqual(route(marked).reason, 'mcap-below-floor'); assert.equal(route(marked).action, 'route');
    const seen = smallcapCapStatus([low], new Set(['AMD']), 8e8);
    assert.deepEqual([seen.belowFloor.length, seen.aboveBand.length, seen.noFreshValue[0].marketCapUsd], [0, 0, null]);
  });
  check('currency check of the lamps: no ratio against a bound', () => {
    const { annualCurrencyLeak } = require('../src/scoring/lamps.js');
    const leaky = (s) => change(s, (c) => { c.meta.tradingCurrency = 'USD'; c.annual.annualRev[0] = { value: 2e13 }; c.metrics.revenueTTM = { value: 1e11 }; c.timeseries.revenueQ = c.timeseries.revenueQ.map(() => ({ value: 2.5e10 })); });
    assert.equal(annualCurrencyLeak(leaky(full)), true); assert.equal(annualCurrencyLeak(leaky(AMD)), null);
  });
  check('valuation feed: no earnings, cash flow or book yield', () => {
    const { rowFor } = require('../scripts/write-bewertung-export.js'), ready = (s) => change(s, (c) => { Object.assign(c.meta, { tradingCurrency: 'USD', tradingCurrencyOriginal: 'USD' }); });
    const r = rowFor(ready(AMD)), f = rowFor(ready(full));
    assert.ok(f && Number.isFinite(f.ep), 'the counter-case has no yield, so this check sees nothing: ' + JSON.stringify(f));
    for (const k of ['ep', 'cp', 'bp']) assert.equal(r?.[k] ?? null, null, k);
    assert.ok(!JSON.stringify(r ?? null).includes(String(AMD.marketCapLowerBound.value)));
  });
  check('filter list: market value and size class empty, no check of the enterprise value', () => {
    const { buildUniverse, evInReportingCurrency, evImplausible } = require('../scripts/write-filter-universe.js');
    const ev = (s) => change(s, (c) => { c.metrics.enterpriseValue = { value: 4e13 }; Object.assign(c.annual.annualBalance[0], { totalDebt: 1e9, totalCash: 1e9 }); });
    assert.deepEqual([evInReportingCurrency(ev(AMD)), evImplausible(ev(AMD))], [false, false]); assert.equal(evImplausible(ev(full)), true);
    const feed = (s) => { const c = change(s, (x) => { Object.assign(x.meta, { tradingCurrency: 'USD', tradingCurrencyOriginal: 'USD' }); }), e = rowOf([c], 'AMD'); return buildUniverse({ snapshots: [c], boards: new Map([['AMD', { branch: 'semiconductors', row: { ...e, snapshot: undefined, rank: 1 } }]]), generatedAt: '2026-12-19T12:00:00Z' }).rows[0]; };
    const a = feed(AMD), b = feed(full), held = String(AMD.marketCapLowerBound.value);
    assert.equal(a.t, 'AMD'); assert.equal(a.mc ?? null, null); assert.equal(b.mc, 9e11); assert.ok(!JSON.stringify(a).includes(held));
  });
  check('board export: the row keeps an empty market value', () => {
    const { mapBoardRow } = require('../scripts/write-findash-export.js'), e = score(all), ranked = S.produceRankings(e, { topN: 50, overviewFull: true });
    const row = Object.values(ranked.full).flatMap((b) => [...(b.profitable || []), ...(b.unprofitable || [])]).find((r) => r.ticker === 'AMD');
    assert.ok(row, 'AMD stands on no board'); const out = mapBoardRow(row, 0);
    assert.deepEqual([out.marketCap, out.mcapBand, out.mcapKlasse], [null, null, null]); assert.ok(!JSON.stringify(out).includes(String(AMD.marketCapLowerBound.value)));
  });
  check('Rule of 40: no market value on or off the board, so no size class', () => {
    const r40 = require('../scripts/write-rule40-export.js'), count = () => ({ offBoardMcapUsdDirect: 0, offBoardMcapNull: 0 }), meta = { ...AMD.meta, tradingCurrency: 'USD', tradingCurrencyOriginal: 'USD' };
    assert.equal(r40.mcapBelegt(null, AMD, meta, count()), null); assert.equal(r40.mcapBelegt({ row: { marketCap: null } }, AMD, meta, count()), null);
    assert.equal(r40.mcapBelegt(null, full, meta, count()), 9e11); assert.equal(r40.klasseR40({ onBoard: false, marketCap: null }), null);
    assert.equal(r40.datenSuspekt(AMD), false); assert.equal(r40.datenSuspekt(low), true);
  });
  check('Rule of 40: a firm the scoring excludes gets no rank here either, with the switch only', () => {
    const { sammleKandidaten } = require('../scripts/write-rule40-export.js'), AAPL = of('AAPL'), dir = path.join(TMP, 'r40');
    put('r40/v1/index.json', JSON.stringify({ schema: 'findash-export/v1', generated_at: F.asOf + 'T09:00:00.000Z', branches: ['technology'] })); put('r40/v1/full/technology.json', JSON.stringify({ profitable: [], unprofitable: [] }));
    const listed = (s, on) => {
      put('r40/snap/AAPL.json', JSON.stringify(s)); if (on) process.env.W17_OFFICIAL_ONLY = '1';
      try { return sammleKandidaten({ v1Dir: path.join(dir, 'v1'), snapshotsDir: path.join(dir, 'snap') }).kandidaten.length; } finally { delete process.env.W17_OFFICIAL_ONLY; }
    };
    const unread = change(AAPL, (s) => { s.meta.reportNotRead = { form: '10-Q', filed: '2026-12-22' }; });
    assert.deepEqual([listed(AAPL, true), listed(unread, true), listed(unread, false)], [1, 0, 1]);
  });
  check('sales comparison: a row without a market value is left out, the bound is no substitute', () => {
    const { exclusionOf } = require('../scripts/write-umsatz-vergleich-export.js'), ends = ['2026-09-30', '2025-09-30'];
    const source = { revenueQ: [150, 100], revenueQEnds: ends, reportedRevenueQEnds: ends }, row = { ticker: 'AMD', rankGrund: null, revGrowthBasis: 'quarter', marketCapLowerBound: { value: 9e11 } };
    assert.equal(exclusionOf({ ...row, marketCap: 9e11 }, F.asOf, source), null);
    assert.equal(exclusionOf({ ...row, marketCap: null }, F.asOf, source), 'ohneBoersenwert');
  });
  check('history and list of the excluded: nothing stored as a market value', () => {
    const { buildPit } = require('../scripts/write-board-history.js'), { zeile } = require('../scripts/write-excluded-list.js'), { captureSnapshot } = require('../lib/export-provenance.js');
    assert.equal(buildPit(AMD, new Set(), 'AMD').marketCap, null); assert.equal(buildPit(full, new Set(), 'AMD').marketCap, 9e11);
    assert.equal(zeile(rowOf([low], 'AMD')).marketCap, null); assert.equal(zeile(rowOf([low], 'AMD')).reason, 'size-not-proven');
    const c = captureSnapshot(AMD); assert.equal(c.marketCap.normalizedValue ?? null, null); assert.ok(!JSON.stringify(c).includes(String(AMD.marketCapLowerBound.value)));
  });
  // The market internals have theirs in tests/druckenmiller/missing-market-cap.test.js; only that folder may import them.

  // The newest year decides.
  const ORCL = of('ORCL'), CRM = of('CRM'), software = formulas['software-comm-services'], semis = formulas.semiconductors;
  check('an empty newest year is not answered by an older one, in official records only', () => {
    assert.equal(ORCL.annual.annualFCF[0], null); assert.ok(ORCL.annual.annualFCF.some((v) => v && Number.isFinite(v.value)));
    assert.deepEqual([...new Set(norm(ORCL, 'annualFCF'))], [null]);
    const bare = change(ORCL, (s) => { delete s.officialRecord; for (const rows of Object.values(s.meta.statementPeriods)) if (Array.isArray(rows)) for (const m of rows) if (m) m.basis = 'yahoo-statement'; });
    assert.ok(norm(bare, 'annualFCF').some(Number.isFinite)); assert.equal(S.trackOf(bare, software), 'profitable');
    assert.equal(S.trackOf(ORCL, software), 'undecided');
    assert.deepEqual([rowOf(all, 'ORCL').action, rowOf(all, 'ORCL').reason, rowOf(all, 'ORCL').score], ['exclude', 'track-undecided', null]);
    // Revenue keeps its older years: an emptied series would read as a firm without revenue.
    assert.ok(!NEWEST_YEAR_DECIDES.has('annualRev'));
    const noRev = change(ORCL, (s) => { s.annual.annualRev[0] = null; }); assert.ok(norm(noRev, 'annualRev').some(Number.isFinite)); assert.notEqual(route(noRev).action, 'survival');
  });
  check('official figures only: growth of an older period than the newest report gives no rank', () => {
    const { newestWithoutGrowth } = require('../lib/stale-period.js'), AAPL = of('AAPL'), end = AAPL.timeseries.revenueQEnds[0];
    const blank = (s, at) => { s.timeseries.revenueQ[at] = null; s.timeseries.revenueQEnds[at] = null; };
    const gap = change(AAPL, (s) => { blank(s, 4); }), later = change(gap, (s) => { s.annual.annualRevEnds[0] = '2026-03-28'; });
    const none = change(later, (s) => { s.annual.annualRev = s.annual.annualRev.map(() => null); for (let i = 1; i < s.timeseries.revenueQ.length; i++) blank(s, i); });
    assert.equal(newestWithoutGrowth(AAPL), null);
    assert.equal(newestWithoutGrowth(gap), null, 'the year ends with the newest quarter');
    assert.equal(newestWithoutGrowth(later), end);
    const with_ = (s) => { process.env.W17_OFFICIAL_ONLY = '1'; try { return S.routeEntry(s, formulas); } finally { delete process.env.W17_OFFICIAL_ONLY; } };
    assert.equal(with_(AAPL).action, 'route'); assert.equal(with_(gap).action, 'route');
    assert.deepEqual([with_(later).action, with_(later).reason], ['exclude', 'newest-report-without-growth']);
    assert.notEqual(with_(none).reason, 'newest-report-without-growth', 'a firm without any growth is not held for an older one');
    // The newest report prints the quarter a year ago beside its own: that growth is the newest there is (Hecla).
    const prior = new Date(Date.parse(end) - 364 * 864e5).toISOString().slice(0, 10);
    const printed = (currentEnd, more = () => {}) => change(later, (s) => { s.growthComparison = { value: 9e10, end: prior, currentEnd, basis: 'official-statement' }; more(s); });
    assert.equal(newestWithoutGrowth(printed(end)), null); assert.equal(with_(printed(end)).action, 'route');
    assert.equal(newestWithoutGrowth(printed('2026-06-27')), end, 'the comparison of another quarter');
    // A producer whose comparison is not proven before price hedges has no growth of the newest quarter (Occidental).
    assert.equal(newestWithoutGrowth(printed(end, (s) => { s.growthRevenue = { annualRev: s.annual.annualRev, revenueQ: s.timeseries.revenueQ }; })), end);
    // The reported pair is there, but not the one before hedging (Black Stone Minerals).
    const hedged = (at) => change(AAPL, (s) => { s.annual.annualRevEnds[0] = '2026-03-28'; const own = [...s.timeseries.revenueQ]; if (at >= 0) own[at] = null; s.growthRevenue = { annualRev: s.annual.annualRev, revenueQ: own }; });
    assert.equal(newestWithoutGrowth(hedged(-1)), null); assert.equal(newestWithoutGrowth(hedged(4)), end);
    // A report newer than the quarter whose comparison is proven.
    assert.equal(newestWithoutGrowth(change(printed(end), (s) => { s.meta.mostRecentQuarter = '2026-12-31'; })), '2026-12-31');
    assert.equal(S.routeEntry(later, formulas).action, 'route', 'switch off: unchanged');
    const newer = change(AAPL, (s) => { s.meta.reportNotRead = { form: '10-Q', filed: '2026-12-22' }; });
    assert.deepEqual([with_(newer).action, with_(newer).reason], ['exclude', 'report-not-read']); assert.equal(S.routeEntry(newer, formulas).action, 'route');
  });
  // Method decision of 2026-12-28, points 7 and 9.
  const switched = (fn) => { process.env.W17_OFFICIAL_ONLY = '1'; try { return fn(); } finally { delete process.env.W17_OFFICIAL_ONLY; } };
  check('official figures only: no rank without any proven growth, and a proven zero keeps it', () => {
    const AAPL = of('AAPL'), at = (s) => switched(() => { const e = S.routeEntry(s, formulas); return [e.action, e.reason ?? null]; });
    const flat = (s) => { for (const [box, f] of [['timeseries', 'revenueQ'], ['annual', 'annualRev'], ['annual', 'annualGP']]) s[box][f] = s[box][f].map((r) => (r === null ? null : { ...r, value: f === 'annualGP' ? 4e10 : 9e10 })); };
    const noPair = (s) => { for (const [box, f] of [['timeseries', 'revenueQ'], ['annual', 'annualRev']]) s[box][f] = s[box][f].map((r, i) => (i ? null : r)); };
    const noProfitPair = (s) => { s.annual.annualGP = s.annual.annualGP.map((r, i) => (i ? null : r)); };
    const zero = change(AAPL, flat), none = change(AAPL, (s) => { noPair(s); noProfitPair(s); }), profitOnly = change(AAPL, noPair);
    assert.equal(S.rawAxisValue(zero, 'revGrowthLevel', software, 'profitable', null, null), 0); assert.deepEqual(at(zero), ['route', null], 'proven zero growth is a value');
    assert.deepEqual(at(change(zero, noProfitPair)), ['route', null], 'also as the only growth there is');
    assert.equal(S.rawAxisValue(none, 'revGrowthLevel', software, 'profitable', null, null), null);
    assert.deepEqual(at(none), ['exclude', 'no-proven-growth']);
    assert.equal(S.routeEntry(none, formulas).action, 'route', 'switch off: unchanged');
    // The other axes of the firm are there; their weights must not be spread to a score.
    const e = switched(() => rowOf([none, ...all.filter((s) => s !== AAPL)], 'AAPL')); assert.deepEqual([e.action, e.score], ['exclude', null]);
    assert.ok(Number.isFinite(S.rawAxisValue(none, 'capitalEfficiency', software, 'profitable', null, null)));
    assert.deepEqual(at(profitOnly), ['route', null], 'gross profit growth of the newest year is a proven growth figure');
    // The newest report has no growth at all and only gross profit of an older year grows: that is older data.
    const old = change(profitOnly, (s) => { s.annual.annualRevEnds[0] = '2026-03-28'; });
    assert.deepEqual(at(old), ['exclude', 'no-proven-growth']);
  });
  check('official figures only: a held firm keeps the board it belongs to and a reason in plain German, in the list of the firms without a rank', () => {
    const { buildExcludedList } = require('../scripts/write-excluded-list.js'), CASH = 'Die Rangliste der Branche trennt Firmen danach, ob nach allen Ausgaben Geld übrig bleibt. Das ist für die letzten zwölf Monate im Bericht nicht eindeutig belegt. Deshalb dort ohne Rang.';
    const list = (universe) => buildExcludedList(S.scoreUniverse(universe, formulas), universe).rows, one = (rows, t) => rows.find((r) => r.ticker === t);
    const noProfit = change(AMD, (s) => { s.annual.annualOpInc[0] = null; s.annual.annualNetIncome[0] = null; });
    const noGrowth = change(CRM, (s) => { for (const [box, f] of [['timeseries', 'revenueQ'], ['annual', 'annualRev'], ['annual', 'annualGP']]) s[box][f] = s[box][f].map((r, i) => (i ? null : r)); });
    const rows = switched(() => list([ORCL, noProfit, noGrowth])), show = (r) => [r.reason, r.board, r.reasonText];
    assert.deepEqual(show(one(rows, 'ORCL')), ['track-undecided', 'software-comm-services', CASH]); assert.deepEqual(show(one(rows, 'ORCL').beine[0]), show(one(rows, 'ORCL')));
    assert.deepEqual(show(one(rows, 'AMD')), ['track-undecided', 'semiconductors', 'Die Rangliste der Branche trennt Firmen nach Gewinn und Verlust. Ob die Firma im letzten vollen Geschäftsjahr Gewinn gemacht hat, ist im Bericht nicht eindeutig belegt. Deshalb dort ohne Rang.'], 'this board does not ask for the cash');
    assert.deepEqual(show(one(rows, 'CRM')), ['no-proven-growth', 'software-comm-services', 'Ob die Firma zuletzt gewachsen ist, ist im Bericht nicht eindeutig belegt. Deshalb ohne Rang.']);
    assert.ok(one(rows, 'ORCL').marketCap > 0 && Number.isFinite(one(rows, 'ORCL').revGrowthYoYPct)); assert.equal(one(rows, 'CRM').revGrowthYoYPct, null);
    const later = change(of('AAPL'), (s) => { s.timeseries.revenueQ[4] = null; s.timeseries.revenueQEnds[4] = null; s.annual.annualRevEnds[0] = '2026-03-28'; }), newer = change(of('AAPL'), (s) => { s.meta.reportNotRead = { form: '10-Q', filed: '2026-12-22' }; });
    for (const s of [later, newer, ORCL, noProfit, noGrowth]) { const e = switched(() => S.routeEntry(s, formulas)); assert.equal(e.board, s === later || s === newer ? 'tech-hardware' : e.board); assert.match(e.reasonText, /^[A-Z][^–—:]+\. Deshalb (dort )?ohne Rang\.$/); assert.ok(!e.reasonText.includes(e.reason)); }
    assert.match(switched(() => S.routeEntry(later, formulas)).reasonText, /^Für den neuesten Bericht bis 26\.09\.2026 fehlt der Umsatz des gleichen Zeitraums ein Jahr davor\. Das gezeigte Wachstum gilt für das Quartal bis 27\.06\.2026\. Deshalb ohne Rang\.$/, 'the shown growth is proven, but for another period');
    for (const r of list([ORCL, noProfit])) assert.ok(!('board' in r) && !('reasonText' in r) && r.reason === 'track-undecided', 'switch off: no new field');
  });
  check('official figures only: no current acceleration from older years when the newest year has no revenue (Clorox)', () => {
    const R = require('../src/scoring/axes.js').revAcceleration;
    const firm = (rev, ends, more = {}) => ({ officialRecord: STAMP, meta: { ticker: 'CLX', statementPeriods: { revenueQ: [{ basis: 'official-statement' }], annualRev: rev.map((v) => (v === null ? null : { basis: 'official-statement', duration: '12M', days: 365 })) } }, metrics: {}, timeseries: {}, ...more,
      annual: { annualRev: rev.map((v) => (v === null ? null : { value: v })), annualRevEnds: ends } });
    const Y = ['2026-06-30', '2025-06-30', '2024-06-30', '2023-06-30'], known = firm([6720, 7104, 7093, 7389], Y), without = firm([null, 7104, 7093, 7389], [null, ...Y.slice(1)]);
    assert.ok(Math.abs(switched(() => R(known)) + 0.0556049) < 1e-6); assert.equal(switched(() => R(without)), null);
    assert.ok(Math.abs(R(without) - 0.0416104) < 1e-6, 'switch off: unchanged');
    // The year is not even in the list, but a quarter a year later proves that it has ended.
    const later = (end) => firm([7104, 7093, 7389], Y.slice(1), { timeseries: { revenueQ: [{ value: 1700 }], revenueQEnds: [end] } });
    assert.equal(switched(() => R(later('2026-09-30'))), null); assert.ok(switched(() => R(later('2026-03-31'))) > 0.04);
    // The words beside the empty figure name the missing year, not the two older years nobody used.
    const P = (s) => { const { code, reason, today, shadow } = require('../lib/annual-pairs.js').annualPairsShadow(s).acceleration; return [code, today, shadow, reason]; };
    assert.deepEqual(switched(() => P(without)), ['newest-year-missing', null, null, 'Keine Beschleunigung: Der Umsatz des neuesten Geschäftsjahres ist nicht belegt, ältere Jahre sagen nichts über die heutige Beschleunigung.']);
    assert.equal(switched(() => P(known))[0], 'adjacent'); assert.equal(P(without)[0], 'adjacent', 'switch off: unchanged');
    const { revAccelerationBasisForSnapshot: basis } = require('../scripts/write-findash-export.js'); assert.equal(switched(() => basis(without)).basis, 'none'); assert.equal(basis(without).basis, 'year');
  });
  check('every series of the list: the newest period decides under the stamp, and only there', () => {
    assert.deepEqual([...NEWEST_YEAR_DECIDES].sort(), ['annualBalance.accountsReceivable', 'annualBalance.totalCash', 'annualFCF', 'annualGP', 'annualNetIncome', 'annualOCF', 'annualOpInc', 'annualSBC', 'opIncQ']);
    for (const name of NEWEST_YEAR_DECIDES) {
      const [field, key] = name.split('.'), [box, format] = FIELD_REGISTRY[field], cell = (v) => (key ? { [key]: v } : format === 'scalar' ? v : { value: v });
      const at = (basis, stamp) => ({ ...(stamp && { officialRecord: STAMP }), meta: { ticker: 'T', statementPeriods: { [field]: [null, { basis }] } }, [box]: { [field]: [cell(null), cell(5)] } });
      assert.deepEqual(norm(at('official-statement', true), field, key), [null, null], name);
      assert.deepEqual(norm(at('yahoo-statement', false), field, key), [null, 5], name);
    }
  });
  // Two years with marks; the same record without the stamp shows what today's records keep doing.
  const years = (annual, stamp = true) => ({ ...(stamp && { officialRecord: STAMP }), meta: { ticker: 'T', statementPeriods: Object.fromEntries(Object.entries(annual).map(([k, v]) => [k, v.map(() => ({ basis: stamp ? 'official-statement' : 'yahoo-statement' }))])) }, metrics: {}, timeseries: {},
    annual: Object.fromEntries(Object.entries(annual).map(([k, v]) => [k, v.map((x) => (k === 'annualBalance' ? { accountsReceivable: x } : FIELD_REGISTRY[k][1] === 'scalar' ? x : { value: x }))])) });
  check('an older revenue year answers for the newest one in no level and no comparison', () => {
    const margin = (a, stamp) => S.rawAxisValue(years(a, stamp), 'marginLevel', formulas['tech-hardware'], 'profitable', null, null), lamp = (name, a, stamp) => evaluateLamps(years(a, stamp)).active.includes(name);
    const gap = { annualRev: [null, 100, 100], annualGP: [60, 50, 50] };
    assert.deepEqual([margin(gap), margin(gap, false), margin({ annualRev: [100, 100], annualGP: [60, 50] })], [null, 0.5, 0.6]);
    const paid = { annualRev: [null, 100], annualSBC: [90, 90] };
    assert.deepEqual([lamp('highDilution', paid), lamp('highDilution', paid, false), lamp('highDilution', { ...paid, annualRev: [100, 100] })], [false, true, true]);
    // Receivables doubled in the newest year; revenue is known for older years only, or receivables skip a year.
    const owed = { annualRev: [null, 100, 100], annualBalance: [200, 100, 100] };
    assert.deepEqual([lamp('arDivergence', owed), lamp('arDivergence', owed, false), lamp('arDivergence', { ...owed, annualRev: [100, 100, 100] })], [false, true, true]);
    const skipped = { annualRev: [100, 100, 100], annualBalance: [200, null, 100] };
    assert.deepEqual([lamp('arDivergence', skipped), lamp('arDivergence', skipped, false)], [false, true]);
  });
  check('profit tier: an older quarter is not taken for the newest one', () => {
    const at = (q) => { const s = years({ annualOpInc: [-9, -9] }); s.timeseries.opIncQ = q.map((v) => ({ value: v })); s.meta.statementPeriods.opIncQ = q.map(() => ({ basis: 'official-statement' })); return profitTierOf(s); };
    assert.deepEqual([at([-1, -5]), at([null, -1, -5])], ['kurz-vor-profitabel', 'nicht-profitabel']);
  });
  check('official figures only: a loss in the year and the newest quarter are named each for its period, and nothing is foretold from them', () => {
    const { profitState } = require('../src/scoring/profit-tier.js');
    const firm = (op, q, { ni, niQ } = {}) => { const s = years({ annualOpInc: op, annualNetIncome: ni || op.map(() => 5) }); s.annual.annualOpIncEnds = op.map((v, i) => `${2025 - i}-12-31`); s.annual.annualNetIncomeEnds = s.annual.annualOpIncEnds;
      for (const [f, row] of [['opIncQ', q], ['netIncomeQ', niQ || q.map(() => 5)]]) { s.timeseries[f] = row.map((v) => (v === null ? null : { value: v })); s.timeseries[f + 'Ends'] = row.map((v, i) => ['2026-09-30', '2026-06-30', '2026-03-31'][i]); s.meta.statementPeriods[f] = row.map((v) => (v === null ? null : { basis: 'official-statement' })); }
      return s; };
    const at = (...a) => switched(() => { const s = firm(...a), st = profitState(s); return [profitTierOf(s), st && st.text, st && st.quarter]; });
    const year = 'Jahresverlust (Geschäftsjahr bis 31.12.2025)', op = 'Gemeint ist das operative Ergebnis.', profit = { end: '2026-09-30', result: 'profit' };
    // The newest quarter is positive: with others behind it, after a quarter with a loss, and alone, as the one-basis rule can leave it.
    for (const q of [[4, 3, 2], [4, -3, -2], [4]]) assert.deepEqual(at([-9, -9], q), ['nicht-profitabel', `${year}; neuestes Quartal mit Gewinn (bis 30.09.2026). ${op}`, profit]);
    // Only an older quarter is positive and the newest one is unknown: nothing about today. The loss of the year stays one of the year.
    assert.deepEqual(at([-9, -9], [null, 4, 3]), [null, `${year}. Das neueste Quartal ist nicht belegt. ${op}`, null]);
    assert.deepEqual([at([-9, -9], [null, -4, -3]), at([-9, -9], [])].map((x) => [x[0], x[2]]), [['nicht-profitabel', null], ['nicht-profitabel', null]]);
    // Negative again: the older profit hides nothing, and shrinking losses foretell nothing either.
    for (const q of [[-1, 4, 3], [-1, -5, -9]]) assert.deepEqual(at([-9, -9], q), ['nicht-profitabel', `${year}; neuestes Quartal mit Verlust (bis 30.09.2026). ${op}`, { end: '2026-09-30', result: 'loss' }]);
    // One definition for both periods: without an operating result of the year both are net income, and a positive operating quarter does not stand in.
    assert.deepEqual(at([null, 3], [4, 4], { ni: [-7, 1], niQ: [-2, 6] }), ['nicht-profitabel', `${year}; neuestes Quartal mit Verlust (bis 30.09.2026). Gemeint ist der Jahresüberschuss.`, { end: '2026-09-30', result: 'loss' }]);
    assert.deepEqual(at([null, 3], [-4, 4], { ni: [-7, 1], niQ: [2, 6] })[2], profit);
    assert.deepEqual([at([9, -9], [4, 3]), at([0, 1], [-4, 3])], [['seit-kurzem-profitabel', null, null], ['seit-kurzem-profitabel', null, null]], 'no loss in the year, no such statement');
    assert.deepEqual([profitTierOf(firm([-9, -9], [4, -3])), profitState(firm([-9, -9], [4, -3]))], ['kurz-vor-profitabel', null], 'switch off: unchanged');
    const lossYear = change(CRM, (s) => { s.annual.annualOpInc[0] = { value: -9 }; }), row = () => rowOf([lossYear, AMD], 'CRM');
    assert.equal(switched(row).profitState.quarter.result, 'profit');
    const W = require('../scripts/write-findash-export.js');
    for (const map of ['mapBoardRow', 'mapOverviewRow', 'mapSurvivalRow']) { assert.deepEqual(W[map]({ ...row(), profitState: { text: 'x' } }, 0).profitState, { text: 'x' }, map); assert.ok(!Object.hasOwn(W[map](row(), 0), 'profitState'), map); }
    assert.ok(!Object.hasOwn(row(), 'profitState')); assert.ok(!Object.hasOwn(switched(() => rowOf([CRM, AMD], 'AMD')), 'profitState'));
  });
  check('profit streak: counted from the record itself, never from the store keyed by the ticker', () => {
    const streak = require('../src/scoring/profit-streak.js');
    streak._setKarte(new Map([['AMD', { _fys: [2025, 2024], annualOpInc: [-1, -1], annualNetIncome: [-1, -1] }]]));
    try {
      assert.deepEqual(rowOf([AMD], 'AMD').profitStreak, streak.officialProfitStreak(AMD)); assert.ok(streak.officialProfitStreak(AMD).jahre > 0); assert.equal(streak.profitStreakOf('AMD').jahre, 0);
    } finally { streak._setKarte(null); }
    const of2 = (op, ni, ends) => streak.officialProfitStreak({ ...years({ annualOpInc: op, annualNetIncome: ni }), annual: { ...years({ annualOpInc: op, annualNetIncome: ni }).annual, annualOpIncEnds: ends } });
    const dec = ['2025-12-31', '2024-12-31', '2023-12-31'];
    assert.deepEqual(of2([3, 2, -1], [1, 1, 1], dec), { jahre: 2, basis: 'opInc', tiefe: 3, mindestens: false, letzterVerlust: 2023 });
    assert.equal(of2([3, 2, -1], [1, 1, 1], ['2026-01-31', '2025-01-31', '2024-01-31']).letzterVerlust, null);
    assert.deepEqual(of2([null, 2, 2], [1, -1, 1], dec), { jahre: 1, basis: 'netIncome', tiefe: 3, mindestens: false, letzterVerlust: 2024 });
    assert.equal(of2([null, 2, 2], [null, 1, 1], dec), null);
  });
  check('free cash flow unknown: the operating cash flow of a fiscal year proves nothing for the twelve months, their own proven sign does', () => {
    const ocf = (v, sign) => S.trackOf(change(ORCL, (s) => { s.annual.annualOCF[0] = v === null ? null : { value: v }; delete s.freeCashFlowSign; if (sign) s.freeCashFlowSign = { value: sign, end: '2026-08-31' }; }), software);
    assert.deepEqual([ocf(-1), ocf(1), ocf(0), ocf(null)], Array(4).fill('undecided')); assert.deepEqual([ocf(-1, 1), ocf(-1, -1), ocf(1, -1)], ['profitable', 'unprofitable', 'unprofitable']);
    // A known amount of the year, and a margin, decide nothing beside the twelve months: neither against their sign nor in its place.
    const crm = (year, sign, margin = CRM.metrics.fcfMarginTTM) => S.trackOf(change(CRM, (s) => { s.annual.annualFCF[0] = { value: year }; s.metrics.fcfMarginTTM = margin; if (sign) s.freeCashFlowSign.value = sign; else delete s.freeCashFlowSign; }), software);
    assert.equal(S.trackOf(CRM, software), 'profitable');
    assert.deepEqual([crm(-5, 1), crm(5, -1), crm(5, null), crm(-5, null), crm(5, null, { value: null })], ['profitable', 'unprofitable', 'undecided', 'undecided', 'undecided']);
  });
  // Johnson & Johnson and Exelixis with four other drug makers, as the loader builds them from the statements of 2026-12-19 (second round, point 1).
  check('an open cash flow holds the rank on the branch board alone: the quality board does not use it, and nothing is filled in or weighted anew for it', () => {
    const Q = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures/official-quality/firms.json.gz')))).map(steady), quality = require('../src/scoring/formulas/quality/index.js'), { qualityRoute } = require('../src/scoring/quality-route.js');
    const onQuality = (snaps) => switched(() => S.scoreUniverse(snaps, quality, { classify: qualityRoute, growthBoost: false })), onBranch = (snaps) => switched(() => S.scoreUniverse(snaps, formulas)), one = (rows, t) => rows.find((r) => r.ticker === t), axes = (r) => r._axes.map((a) => [a.key, a.pct, a.weight]);
    const sure = Q.map((x) => change(x, (s) => { s.freeCashFlowSign = { value: 1, end: '2026-09-30' }; })), open = onQuality(Q), known = onQuality(sure);
    for (const t of ['JNJ', 'EXEL']) {
      const snap = Q.find((s) => s.meta.ticker === t), branch = one(onBranch(Q), t); assert.equal(snap.freeCashFlowSign, undefined, t); assert.equal(snap.metrics.fcfMarginTTM?.value ?? null, null, t);
      assert.deepEqual([branch.score, branch.reason, branch.board], [null, 'track-undecided', 'health-care'], t); assert.match(branch.reasonText, /^Die Rangliste der Branche trennt Firmen danach, ob nach allen Ausgaben Geld übrig bleibt\. .* Deshalb dort ohne Rang\.$/);
      const row = one(open, t); assert.ok(Number.isFinite(row.score), t); assert.deepEqual([row.reason, row.reasonText, row.board], [undefined, undefined, undefined], t + ': the quality board has no reason to name');
      assert.deepEqual(row, one(known, t), t + ': the sign changes nothing there'); assert.ok(Number.isFinite(one(onBranch(sure), t).score), t);
    }
    assert.deepEqual(open, known);
    // A quality figure that is missing stays missing: no figure stands in for it and the weights stay the formula's own.
    const weights = quality['quality-health-care'].axes.map((a) => [a.key, a.w.profitable]), bare = Q.map((x) => (x.meta.ticker === 'JNJ' ? change(x, (s) => { s.annual.annualGP = s.annual.annualGP.map(() => null); s.meta.statementPeriods.annualGP = s.annual.annualGP.map(() => null); s.metrics.grossMargin = { value: null }; }) : x)), jnj = one(onQuality(bare), 'JNJ');
    for (const r of [...open, jnj]) assert.deepEqual(axes(r).map(([k, , w]) => [k, w]), weights, r.ticker);
    assert.ok(axes(one(open, 'JNJ')).some(([k, pct]) => k === 'marginLevel' && pct !== null)); assert.deepEqual(axes(jnj).filter(([k]) => /marginLevel|gpGrowth/.test(k)).map(([, pct]) => pct), [null, null]);
    // Whether the firm earns money is still asked there: without a proven result it does not get on the quality board.
    const unsure = one(onQuality(Q.map((x) => (x.meta.ticker === 'EXEL' ? change(x, (s) => { s.annual.annualOpInc[0] = null; s.annual.annualNetIncome[0] = null; s.meta.statementPeriods.annualOpInc[0] = null; s.meta.statementPeriods.annualNetIncome[0] = null; }) : x))), 'EXEL');
    assert.deepEqual([unsure.action, unsure.reason], ['exclude', 'qc-not-compounder']);
  });
  check('operating income: missing in the newest year, the newest net income decides; without both nothing does', () => {
    const t = (op, ni) => S.trackOf(change(AMD, (s) => { s.annual.annualOpInc[0] = op; s.annual.annualNetIncome[0] = ni; }), semis);
    assert.deepEqual([t({ value: 1 }, null), t({ value: -1 }, null), t(null, { value: 3 }), t(null, { value: -3 }), t(null, null)], ['profitable', 'unprofitable', 'profitable', 'unprofitable', 'undecided']);
  });
  check('the learning of the weights leaves an undecided firm out like the boards do', () => {
    const tickers = buildCalibMatrix(all, formulas); const text = JSON.stringify(tickers, (k, v) => (k === 's' || k === 'snapshot' ? undefined : v instanceof Map ? [...v] : v));
    assert.ok(text.includes('"CRM"') && !text.includes('"ORCL"'));
  });
  check('the switch cannot be lost silently: stamp and evidence have to agree, else the run stops', () => {
    const lost = change(ORCL, (s) => { delete s.officialRecord; });
    assert.throws(() => score([lost]), /an official figure in a record without the stamp/);
    assert.throws(() => score([change(AMD, (s) => { delete s.officialRecord; })]), /without the stamp/);
    assert.throws(() => boundProof({ marketCapLowerBound: AMD.marketCapLowerBound }), /lower bound of its size in a record without the stamp/);
    assert.throws(() => officialSeries({ ...ORCL, officialRecord: 'other' }, 'annualFCF'), /unknown stamp/);
    const mixed = change(CRM, (s) => { s.meta.statementPeriods.annualFCF[0].basis = 'yahoo-statement'; });
    assert.throws(() => score([mixed]), /another source under the official stamp/);
    const bare = change(CRM, (s) => { s.meta.statementPeriods.annualFCF[0] = null; });
    assert.throws(() => norm(bare, 'annualFCF'), /annualFCF\[0\]: a figure without a mark of its source under the official stamp/);
    assert.throws(() => norm(change(ORCL, (s) => { s.annual.annualFCF[0] = { value: 5e9 }; }), 'annualFCF'), /without a mark/);
    assert.throws(() => norm(change(CRM, (s) => { s.meta.statementPeriods.annualBalance[0] = null; }), 'annualBalance', 'totalCash'), /without a mark/);
    assert.equal(ORCL.officialRecord, STAMP); assert.equal(JSON.parse(JSON.stringify(ORCL)).officialRecord, STAMP);
  });
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' FAILED' : 'all green');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
