'use strict';
// Guard for the eight P/E holds of 21.12.2026 in configs/financial-known-cases.json (metric 'pe', vendor summaryDetail.trailingPE,
// passed through unchanged by pull-yahoo.js), on the real day packets of 19.12.2026 (tests/fixtures/hand-table-kgv-20261221.json).
// For seven listings the stored vendor P/E is more than ten times off both the vendor's own forward P/E and market cap divided by
// the net income of the four newest stored quarters (else the latest stored year) of the same packet, while those two agree
// within a factor of three; the company's own earnings per share (case sources) confirm the order of magnitude. The eighth,
// 2442.HK, shows a positive P/E although its filed results for the year to 30.06.2026 and the year before are losses. The value is withheld and the filter export marks the row 'pe-implausible'.
// Two more were reproduced from the filings later the same day (revision 2026-12-21-kgv2): 6523.T (the vendor still uses the
// annual EPS of 3.90 yen without the half-year to 30.09.2026 published on 11.11.2026; trailing about 11) and KLNMA.IS (trailing
// net income 10,740m TL against about 56.6bn TL market cap, about 5; vendor 580).
// Not held: EYDAP.AT (2025 loss, trailing P/E near the vendor's) and 7293.KL (the filings give about 46 against the vendor's 106.5,
// cause unclear; open).
// Band holds (21.12.2026): a trailing P/E moves with the price at every fundamentals pull (FUNDAMENTALS_MAX_AGE_DAYS 7 in
// daily-pull.yml; some rows go weeks without one), so an exact match lapsed at the next pull (8966.T 14,874.85 -> 14,144.04,
// KLNMA.IS 621 -> 580). Each P/E hold now withholds every vendor value within +-50 % of the checked wrong value; once the run
// day (RUN_DATE_UTC) passes recheckBy (2027-01-20) the value stays withheld and a stale event 'metric-recheck-due' asks for a
// new check. Measured on 35 published filter universes (04.11. to 19.12.2026): the ten held rows' wrong values stayed within
// 24 % of the checked value (HISTORY below); every filing P/E lies outside its band by at least a factor of 3.
// Break-once: --prove-red runs the checks on the table without the P/E entries, --prove-red-band without band and recheck date;
// both must exit 1.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

process.env.RUN_DATE_UTC = '2026-12-19';
const root = path.join(__dirname, '..');
const PROVE_RED = process.argv.includes('--prove-red');
const PROVE_RED_BAND = process.argv.includes('--prove-red-band');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex');
const LIVE = ['configs/financial-known-cases.json'];
const before = LIVE.map(sha);

const { applyFinancialCases, validateTable } = require('../lib/financial-known-cases.js');
const { buildUniverse, validateUniverse } = require('../scripts/write-filter-universe.js');
const live = JSON.parse(fs.readFileSync(path.join(root, 'configs/financial-known-cases.json'), 'utf8'));
const KGV = (id) => /-pe-kgv20261221$/.test(id);
const unband = ({ band, recheckBy, ...h }) => h;
const table = PROVE_RED ? { ...live, metricHolds: live.metricHolds.filter((h) => !KGV(h.caseId)) }
  : PROVE_RED_BAND ? { ...live, metricHolds: live.metricHolds.map((h) => (KGV(h.caseId) ? unband(h) : h)) } : live;
validateTable(structuredClone(table));
const fx = require('./fixtures/hand-table-kgv-20261221.json').snapshots;
const TICKERS = ['PSSA3.SA', '2488.KL', 'ME8U.SI', '8957.T', '8966.T', 'YKBNK.IS', '3543.T'];
const LATER = ['6523.T', 'KLNMA.IS'];
const NOT_HELD = ['EYDAP.AT', '7293.KL'];
// Trailing P/E from the companies' own filings (case reasons and sources); for 2442.HK every positive P/E is wrong (loss).
const FILING_PE = { 'PSSA3.SA': 9, '2488.KL': 9, 'ME8U.SI': 22, '8957.T': 17, '8966.T': 14, 'YKBNK.IS': 6, '3543.T': 21, '6523.T': 11, 'KLNMA.IS': 5.3 };
const LOSS = '2442.HK';
const holds = live.metricHolds.filter((h) => KGV(h.caseId));
const apply = (s) => applyFinancialCases(structuredClone(s), { table }).snapshot;

let passed = 0, failed = 0;
const check = (name, fn) => {
  try { fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message.split('\n')[0]); }
};

// Market cap / net income of the four newest stored quarters (else the latest stored year), whatever their dates; an internal
// selection check, not a trailing value (EYDAP.AT's four newest stored quarters date from 2009 to 2014).
const implied = (s) => {
  const q = (s.timeseries?.netIncomeQ || []).slice(0, 4).map((x) => x?.value);
  const ni = q.length === 4 && q.every(Number.isFinite) ? q.reduce((a, b) => a + b, 0) : s.annual?.annualNetIncome?.[0]?.value;
  return s.marketCap.value / ni;
};
const off = (a, b) => Math.abs(Math.log10(a / b));

check('ten holds, one per listing, each on the stored vendor P/E with a +-50 % band and recheck date 2027-01-20', () => {
  assert.deepEqual(holds.map((h) => h.ticker).sort(), [...TICKERS, LOSS, ...LATER].sort());
  for (const h of holds) {
    assert.equal(h.metric, 'pe', h.caseId);
    assert.deepEqual(h.listingAliases || [], [], h.caseId + ': no other listing carries this value on 19.12.2026');
    assert.equal(fx[h.ticker].metrics.pe.value, h.expectedBadValue, h.ticker + ' exact stored vendor value');
    assert.equal(h.band, 0.5, h.caseId); assert.equal(h.recheckBy, '2027-01-20', h.caseId);
  }
});

check('every filing P/E lies outside its band by at least a factor of 3 (2442.HK: a loss, no positive P/E is right)', () => {
  for (const h of holds) {
    if (h.ticker === LOSS) continue;
    const p = FILING_PE[h.ticker], lo = h.expectedBadValue * (1 - h.band), hi = h.expectedBadValue * (1 + h.band);
    const factor = p < lo ? lo / p : p / hi;
    assert.ok(factor >= 3, `${h.ticker}: filing ${p} vs band ${lo}..${hi}, factor ${factor.toFixed(1)}`);
  }
});

check('6523.T and KLNMA.IS: market cap / stored four newest quarters agrees with the filing P/E, the vendor value is >10x off', () => {
  for (const t of LATER) {
    const s = fx[t], imp = implied(s);
    assert.ok(off(imp, FILING_PE[t]) < Math.log10(3), `${t}: ${imp.toFixed(1)} vs filing ${FILING_PE[t]}`);
    assert.ok(off(s.metrics.pe.value, FILING_PE[t]) > 1, t);
    assert.equal(apply(s).metrics.pe.value, null, t);
  }
});

check('each vendor P/E is more than ten times off both checks, and the two checks agree within a factor of three', () => {
  for (const t of TICKERS) {
    const s = fx[t], pe = s.metrics.pe.value, fpe = s.metrics.forwardPE.value, imp = implied(s);
    assert.ok(off(pe, imp) > 1, `${t}: vendor ${pe} vs market cap / net income ${imp.toFixed(2)}`);
    assert.ok(off(pe, fpe) > 1, `${t}: vendor ${pe} vs forward ${fpe}`);
    assert.ok(off(imp, fpe) < Math.log10(3), `${t}: checks disagree (${imp.toFixed(2)} vs ${fpe})`);
  }
});

check('the hold empties the P/E with its reason; nothing else in the packet changes', () => {
  for (const t of TICKERS) {
    const s = apply(fx[t]);
    assert.equal(s.metrics.pe.value, null, t);
    assert.equal(s.metrics.pe.financialMissing.reasonCode, 'metric-held', t);
    assert.match(s.metrics.pe.financialMissing.reason, /^KGV fehlt: /, t);
    const rest = structuredClone(s); rest.metrics.pe = fx[t].metrics.pe;
    assert.equal(JSON.stringify(rest), JSON.stringify(fx[t]), t + ': only metrics.pe differs');
  }
});

check('filter export: P/E empty, peSt unbekannt, reason pe-implausible, forward P/E kept, export valid', () => {
  const feed = buildUniverse({ snapshots: TICKERS.map((t) => apply(fx[t])),
    // an exclusion record stands in for the board join, as in tests/w6-filter-universe.test.js
    excluded: new Map(TICKERS.map((t) => [t, ['non-operating-rev']])), generatedAt: '2026-12-19T09:32:26.499Z' });
  assert.deepEqual(validateUniverse(feed, Buffer.byteLength(JSON.stringify(feed))), []);
  for (const t of TICKERS) {
    const r = feed.rows.find((x) => x.t === t);
    assert.ok(r, t);
    assert.equal(r.pe, undefined, t + ' pe');
    assert.notEqual(r.peSt, 'vorhanden', t + ' peSt');
    assert.ok(r.aus.includes('pe-implausible'), t + ' reason');
    assert.equal(r.fpe, Math.round(fx[t].metrics.forwardPE.value * 100) / 100, t + ' forward P/E unchanged');
  }
});

check('2442.HK: positive vendor P/E beside a stored annual loss is withheld; the filter shows peSt verlust with pe-implausible', () => {
  const s = fx[LOSS];
  assert.ok(s.metrics.pe.value > 0 && s.annual.annualNetIncome[0].value < 0, 'positive P/E, latest stored year a loss');
  assert.equal(apply(s).metrics.pe.value, null);
  const feed = buildUniverse({ snapshots: [apply(s)], excluded: new Map([[LOSS, ['non-operating-rev']]]), generatedAt: '2026-12-19T09:32:26.499Z' });
  assert.deepEqual(validateUniverse(feed, Buffer.byteLength(JSON.stringify(feed))), []);
  const r = feed.rows[0];
  assert.equal(r.pe, undefined); assert.equal(r.peSt, 'verlust'); assert.ok(r.aus.includes('pe-implausible'));
});

const withPe = (t, value, asOf) => { const s = structuredClone(fx[t]); s.metrics.pe.value = value; if (asOf) s.metrics.pe.asOf = asOf; return s; };
const peEvents = (r) => r.events.filter((e) => e.field === 'pe');

check('a price move within the band keeps the hold, without a changed event', () => {
  for (const [t, f] of [['8966.T', 14874.85 / 14144.037], ['KLNMA.IS', 715 / 580.00006], ['3543.T', 0.6], ['PSSA3.SA', 1.45]]) {
    const r = applyFinancialCases(withPe(t, fx[t].metrics.pe.value * f), { table });
    assert.equal(r.snapshot.metrics.pe.value, null, `${t} x${f.toFixed(3)}`);
    assert.ok(!peEvents(r).some((e) => e.reasonCode === 'metric-value-changed'), t);
  }
});

check('a value outside the band (changed vendor earnings) is shown and logged as stale metric-value-changed', () => {
  for (const [t, v] of [['PSSA3.SA', 7.1], ['8966.T', 14144.037 * 1.51], ['8966.T', 14144.037 * 0.49], ['KLNMA.IS', 5.3]]) {
    const r = applyFinancialCases(withPe(t, v), { table });
    assert.equal(r.snapshot.metrics.pe.value, v, `${t} ${v}`);
    assert.ok(peEvents(r).some((e) => e.status === 'stale' && e.reasonCode === 'metric-value-changed'), t);
  }
});

const onRunDay = (day, fn) => { const old = process.env.RUN_DATE_UTC; process.env.RUN_DATE_UTC = day; try { return fn(); } finally { process.env.RUN_DATE_UTC = old; } };
check('both band edges of all ten anchors are withheld, also in the export; values just outside are shown as changed', () => {
  for (const h of holds) {
    for (const f of [1 - h.band, 1 + h.band]) {
      const v = h.expectedBadValue * f, s = withPe(h.ticker, v), r = applyFinancialCases(s, { table });
      assert.equal(r.snapshot.metrics.pe.value, null, `${h.ticker} edge x${f}: ${v}`);
      const feed = buildUniverse({ snapshots: [r.snapshot], excluded: new Map([[h.ticker, ['non-operating-rev']]]), generatedAt: '2026-12-19T09:32:26.499Z' });
      assert.deepEqual(validateUniverse(feed, Buffer.byteLength(JSON.stringify(feed))), []);
      assert.equal(feed.rows[0].pe, undefined, `${h.ticker} edge x${f} export`);
      assert.ok(feed.rows[0].aus.includes('pe-implausible'), `${h.ticker} edge x${f} reason`);
    }
    for (const f of [(1 - h.band) * (1 - 1e-6), (1 + h.band) * (1 + 1e-6)]) {
      const v = h.expectedBadValue * f, r = applyFinancialCases(withPe(h.ticker, v), { table });
      assert.equal(r.snapshot.metrics.pe.value, v, `${h.ticker} outside x${f}`);
      assert.ok(peEvents(r).some((e) => e.reasonCode === 'metric-value-changed'), `${h.ticker} outside x${f} event`);
    }
  }
});

check('after the recheck date (run day) the value stays withheld and a stale metric-recheck-due event is raised', () => {
  // An old vendor pull date (8966.T pulled 15.12.2026) on a late run day: the row is not re-pulled, the hold still comes due.
  const late = onRunDay('2027-01-21', () => applyFinancialCases(structuredClone(fx['8966.T']), { table }));
  assert.equal(late.snapshot.metrics.pe.value, null);
  assert.ok(peEvents(late).some((e) => e.status === 'stale' && e.reasonCode === 'metric-recheck-due' && e.recheckBy === '2027-01-20'));
  // Already held (second pass over a held packet) also raises it.
  const again = onRunDay('2027-01-21', () => applyFinancialCases(late.snapshot, { table }));
  assert.equal(again.snapshot.metrics.pe.value, null);
  assert.ok(peEvents(again).some((e) => e.reasonCode === 'metric-recheck-due'));
  const due = onRunDay('2027-01-20', () => applyFinancialCases(structuredClone(fx['8966.T']), { table }));
  assert.ok(!peEvents(due).some((e) => e.reasonCode === 'metric-recheck-due'), 'on the recheck day itself no event');
  // Outside the band nothing is withheld, so no recheck event either (the value-changed event asks for the check).
  const moved = onRunDay('2027-01-21', () => applyFinancialCases(withPe('8966.T', 30), { table }));
  assert.equal(moved.snapshot.metrics.pe.value, 30);
  assert.ok(!peEvents(moved).some((e) => e.reasonCode === 'metric-recheck-due'));
});

// Replay: each distinct vendor P/E (by row date asOf, 14.10. to 16.12.2026) as published in the filter universe (rounded to 2 decimals;
// PSSA3.SA 5 decimals), run through the hold on the 19.12. packet with that pull date. Wrong regime: held. Right at the time: shown.
const HISTORY = {
  'PSSA3.SA': [[7.88, '11-03', 0], [7.9, '11-05', 0], [7.7, '11-06', 0], [8.09, '11-13', 0], [7.74, '11-20', 0], [0.00098, '11-27', 1], [0.00096, '12-05', 1], [0.00094, '12-12', 1]],
  '2488.KL': [[0.36, '10-31', 1], [0.37, '11-07', 1], [0.36, '11-14', 1], [0.35, '11-21', 1], [0.37, '11-28', 1], [0.37, '12-05', 1], [0.36, '12-12', 1]],
  'ME8U.SI': [[0.29, '11-04', 1], [0.28, '12-05', 1]],
  '8957.T': [[16477.48, '10-30', 1], [15875.45, '12-01', 1]],
  '8966.T': [[14809.52, '10-14', 1], [14874.85, '11-12', 1], [14144.04, '12-15', 1]],
  'YKBNK.IS': [[488.86, '11-03', 1], [606.67, '11-20', 1]],
  '3543.T': [[362.25, '10-15', 1], [384.47, '11-14', 1], [388.26, '12-15', 1]],
  '2442.HK': [[918.57, '11-04', 1], [1164.29, '12-04', 1]],
  '6523.T': [[18.85, '10-14', 0], [314.73, '12-08', 1]],
  'KLNMA.IS': [[650, '11-03', 1], [690, '11-10', 1], [715, '11-17', 1], [684, '11-24', 1], [655, '12-01', 1], [621, '12-09', 1], [580, '12-16', 1]],
};
check('anchor drift: every wrong value the vendor published since October lies within 24 % of the checked value', () => {
  for (const [t, pulls] of Object.entries(HISTORY)) {
    const h = holds.find((x) => x.ticker === t);
    for (const [v, day, wrong] of pulls) if (wrong) assert.ok(Math.abs(v / h.expectedBadValue - 1) < 0.24, `${t} ${v} ${day}`);
  }
});

check('replay of every P/E value published in the filter export since October: wrong values held, values that were right at the time shown', () => {
  for (const [t, pulls] of Object.entries(HISTORY)) for (const [v, day, wrong] of pulls) {
    const r = applyFinancialCases(withPe(t, v, `2026-${day}T12:00:00.000Z`), { table });
    assert.equal(r.snapshot.metrics.pe.value, wrong ? null : v, `${t} ${v} pulled ${day}`);
    assert.ok(!peEvents(r).some((e) => e.reasonCode === 'metric-recheck-due'), `${t} ${day}: before the recheck date`);
  }
});

check('the table rejects a band without recheck date, too wide a band, a far recheck date and a band on another metric', () => {
  const base = holds[0];
  for (const bad of [{ recheckBy: undefined }, { band: 1 }, { band: 0 }, { recheckBy: '2027-02-01' }, { recheckBy: '2026-12-20' }, { metric: 'ebitdaMargins' },
    { band: '0.5' }, { band: [0.5] }, { band: NaN }, { verifiedAt: '2026-02-29', recheckBy: '2026-03-02' }, { verifiedAt: '2026-02-28', recheckBy: '2026-02-30' }]) {
    const h = { ...base, ...bad }; for (const k of Object.keys(bad)) if (bad[k] === undefined) delete h[k];
    assert.throws(() => validateTable({ ...live, metricHolds: [h] }), /Invalid metric hold/, JSON.stringify(bad));
  }
  assert.doesNotThrow(() => validateTable({ ...live, metricHolds: [base] }));
});

check('the two listings without filing evidence of a wrong value keep their vendor P/E', () => {
  for (const t of NOT_HELD) assert.equal(apply(fx[t]).metrics.pe.value, fx[t].metrics.pe.value, t);
});

check('only these listings: an unrelated packet with the same value is unchanged', () => {
  const other = structuredClone(fx['2488.KL']); other.meta = { ...other.meta, ticker: 'OTHER.X' };
  assert.equal(JSON.stringify(applyFinancialCases(other, { table }).snapshot), JSON.stringify(other));
});

check('live files unchanged', () => assert.deepEqual(LIVE.map(sha), before));

console.log(`hand-table-kgv-20261221: ${passed} passed, ${failed} failed${PROVE_RED ? ' (prove-red: table without the P/E entries)' : PROVE_RED_BAND ? ' (prove-red-band: P/E holds without band)' : ''}`);
process.exitCode = failed ? 1 : 0;
