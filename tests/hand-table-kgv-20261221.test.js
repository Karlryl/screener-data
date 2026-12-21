'use strict';
// Guard for the seven P/E holds of 21.12.2026 in configs/financial-known-cases.json (metric 'pe', vendor summaryDetail.trailingPE,
// passed through unchanged by pull-yahoo.js), on the real day packets of 19.12.2026 (tests/fixtures/hand-table-kgv-20261221.json).
// For each listing the stored vendor P/E is more than ten times off both market cap / trailing net income of the same packet and
// the vendor's own forward P/E, while those two agree within a factor of three; the company's own earnings per share (case
// sources) confirm the order of magnitude. The value is withheld and the filter export marks the row 'pe-implausible'.
// Three more listings met the internal check on 19.12.2026 but their filings do not back a wrong value, so they are not held:
// EYDAP.AT (2025 loss, trailing P/E near the vendor's), 7293.KL (about seven times off the annual P/E), 6523.T (the vendor value
// matches the annual EPS of 3.90 yen; outdated, not miscalculated).
// Break-once: node tests/hand-table-kgv-20261221.test.js --prove-red runs the same checks on the table without these entries and
// must exit 1.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

process.env.RUN_DATE_UTC = '2026-12-19';
const root = path.join(__dirname, '..');
const PROVE_RED = process.argv.includes('--prove-red');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex');
const LIVE = ['configs/financial-known-cases.json'];
const before = LIVE.map(sha);

const { applyFinancialCases, validateTable } = require('../lib/financial-known-cases.js');
const { buildUniverse, validateUniverse } = require('../scripts/write-filter-universe.js');
const live = JSON.parse(fs.readFileSync(path.join(root, 'configs/financial-known-cases.json'), 'utf8'));
const KGV = (id) => /-pe-kgv20261221$/.test(id);
const table = PROVE_RED ? { ...live, metricHolds: live.metricHolds.filter((h) => !KGV(h.caseId)) } : live;
validateTable(structuredClone(table));
const fx = require('./fixtures/hand-table-kgv-20261221.json').snapshots;
const TICKERS = ['PSSA3.SA', '2488.KL', 'ME8U.SI', '8957.T', '8966.T', 'YKBNK.IS', '3543.T'];
const NOT_HELD = ['EYDAP.AT', '7293.KL', '6523.T'];
const holds = live.metricHolds.filter((h) => KGV(h.caseId));
const apply = (s) => applyFinancialCases(structuredClone(s), { table }).snapshot;

let passed = 0, failed = 0;
const check = (name, fn) => {
  try { fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message.split('\n')[0]); }
};

// Market cap / trailing net income (last four quarters, else the latest year), both from the same packet.
const implied = (s) => {
  const q = (s.timeseries?.netIncomeQ || []).slice(0, 4).map((x) => x?.value);
  const ni = q.length === 4 && q.every(Number.isFinite) ? q.reduce((a, b) => a + b, 0) : s.annual?.annualNetIncome?.[0]?.value;
  return s.marketCap.value / ni;
};
const off = (a, b) => Math.abs(Math.log10(a / b));

check('seven holds, one per listing, each on the exact stored vendor P/E', () => {
  assert.deepEqual(holds.map((h) => h.ticker).sort(), [...TICKERS].sort());
  for (const h of holds) {
    assert.equal(h.metric, 'pe', h.caseId);
    assert.deepEqual(h.listingAliases || [], [], h.caseId + ': no other listing carries this value on 19.12.2026');
    assert.equal(fx[h.ticker].metrics.pe.value, h.expectedBadValue, h.ticker + ' exact stored vendor value');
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

check('a moved vendor value is shown and logged as stale (the hold matches the exact checked value only)', () => {
  const moved = structuredClone(fx['PSSA3.SA']); moved.metrics.pe.value = 7.1;
  const r = applyFinancialCases(moved, { table });
  assert.equal(r.snapshot.metrics.pe.value, 7.1);
  assert.ok(r.events.some((e) => e.field === 'pe' && e.status === 'stale' && e.reasonCode === 'metric-value-changed'));
});

check('the three listings without filing evidence keep their vendor P/E', () => {
  for (const t of NOT_HELD) assert.equal(apply(fx[t]).metrics.pe.value, fx[t].metrics.pe.value, t);
});

check('only these listings: an unrelated packet with the same value is unchanged', () => {
  const other = structuredClone(fx['2488.KL']); other.meta = { ...other.meta, ticker: 'OTHER.X' };
  assert.equal(JSON.stringify(applyFinancialCases(other, { table }).snapshot), JSON.stringify(other));
});

check('live files unchanged', () => assert.deepEqual(LIVE.map(sha), before));

console.log(`hand-table-kgv-20261221: ${passed} passed, ${failed} failed${PROVE_RED ? ' (prove-red: table without the P/E entries)' : ''}`);
process.exitCode = failed ? 1 : 0;
