'use strict';
// Guard for the wrong board revenues found on 22.12.2026, on the real packets of data day 19.12.2026
// (tests/fixtures/hand-table-board-20261222.json); every figure below is read off the filings named in the case sources.
// - UWMC: how the vendor gets its figure is not known; the filed line is "Total revenue"; growth +63.8 % -> -3.8 %.
//   The hold of 24.10.2026 on the June quarter becomes a value under the same case id, so a stored hold is replaced too.
// - CG and TPG (Borsa Italiana 1CG.MI, 1TPG.MI): the quarters' vendor figures are not explained, its years are segment or fee lines; growth -27.8 % -> +0.4 %, +22.3 % -> -0.2 %.
// - THC (1THC.MI): the vendor adds "Revenue from contract termination", a one-off, to three quarters; growth +18.7 % -> +6.5 %.
//   Operating income of these quarters contains the one-off and is withheld. The filed years are confirmed, so a 2026 year with
//   the one-off stays empty as well.
// - VYLR and CTVA (CTVA.VI, 1CTVA.MI, 2X0.DE): Corteva split on 01.10.2026; the vendor packets of both carry the figures of the
//   whole former Corteva, while each price is of one half. Quarantined; the filter row shows no ratio on these figures.
// - DRVN and GSHD: both firms withdrew their statements (8-K item 4.02 of 03.11. and 09.11.2026) and had filed neither restated
//   ones nor the September quarter on 22.12.2026. Quarantined like HUBG (01.11.2026); the filter rows of all three
//   show no ratio on the withdrawn figures, but price, market cap, dividend yield, forward P/E and the distance to a high.
// - FCF margin: a Yahoo row computed on such a revenue is not usable, neither as the shown margin nor as the cross-check that
//   rejects the SEC figure (lib/fcf-ttm.js vendorUnlessCorrected).
// Break-once: --prove-red runs the same checks without these entries and must exit 1.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

process.env.RUN_DATE_UTC = '2026-12-19';
const root = path.join(__dirname, '..');
const PROVE_RED = process.argv.includes('--prove-red');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex');
const LIVE = 'configs/financial-known-cases.json', before = sha(LIVE);
const { applyFinancialCases, validateTable } = require('../lib/financial-known-cases.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const F = require('../lib/fcf-ttm.js');
const live = JSON.parse(fs.readFileSync(path.join(root, LIVE), 'utf8'));
const REV = '2026-12-22-board', SPLIT = ['VYLR', 'CTVA', 'CTVA.VI', '1CTVA.MI', '2X0.DE'], WITHDRAWN = ['DRVN', 'GSHD'], FIRMS = ['UWMC', 'CG', 'TPG', 'THC'];
const own = live.cases.filter((c) => c.revision === REV);
const table = PROVE_RED ? { ...live, cases: live.cases.filter((c) => c.revision !== REV), coverage: live.coverage.filter((v) => !FIRMS.includes(v.ticker)),
  quarantines: live.quarantines.filter((q) => ![...SPLIT, ...WITHDRAWN].includes(q.ticker)) } : live;
validateTable(structuredClone(table));
const { snapshots: fx, storedUwmcQ2, fcf } = require('./fixtures/hand-table-board-20261222.json');
const v = (r) => (typeof r === 'number' ? r : r?.value ?? null);
const run = (s) => applyFinancialCases(structuredClone(s), { table });
const mio = (rows) => rows.map((r) => (v(r) === null ? null : Math.round(v(r) / 1e3) / 1e3));
const ALIAS = { CG: '1CG.MI', TPG: '1TPG.MI', THC: '1THC.MI' };
let passed = 0, failed = 0;
const check = (name, fn) => {
  try { fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message.split('\n')[0]); }
};

const ENDS = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30'];
// Printed total revenue in USD million; the fourth quarter is the year minus nine months.
const FILED = {
  UWMC: [811.093, 888.003, 901.427, 3160.569 - 2215.322, 843.252],
  CG: [334.1, 1123.5, 254.0, 4779.8 - 2878.7, 332.7],
  TPG: [1221.112, 1841.424, 500.006, 4670.212 - 3178.930, 1223.517],
  THC: [5631, 5628, 5368, 21310 - 15783, 5289],
};
const GROWTH = { UWMC: [63.76, -3.81], CG: [-27.76, 0.42], TPG: [22.28, -0.20], THC: [18.68, 6.47] };
const YEARS = { CG: [4779.8, 5425.8, 2963.9, 4438.7], TPG: [4670.212, 3500.082, 2389.911, 2002.887] };

check('40 cells: every expected bad value is the stored vendor cell; sources are filings with page, quote and currency', () => {
  assert.equal(own.length, 40);
  for (const c of own) for (const t of [c.ticker, ...(c.listingAliases || [])]) {
    const box = fx[t][c.periodType === '12M' ? 'annual' : 'timeseries'], i = box[c.field + 'Ends'].indexOf(c.period);
    assert.equal(v(box[c.field][i]), c.expectedBadValue, c.caseId + ' ' + t);
    assert.ok(c.sources.every((s) => /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\//.test(s.url) && s.page && s.quote && s.currency === 'USD'), c.caseId);
    assert.deepEqual(c.listingAliases || [], ALIAS[c.ticker] ? [ALIAS[c.ticker]] : [], c.caseId);
  }
});

check('reasons name the vendor figure and the filed figure of their own cell', () => {
  const de = (x) => (Math.abs(x) / 1e6).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' Mio. USD';
  const fixed = own.filter((c) => c.replacementValue !== c.expectedBadValue);
  assert.equal(fixed.length, 32);
  for (const c of fixed) {
    if (c.field !== 'grossProfitQ') assert.ok(c.reason.includes(de(c.expectedBadValue)), c.caseId + ' vendor');
    if (c.replacementValue !== null) assert.ok(c.reason.includes(de(c.replacementValue)), c.caseId + ' filed');
    assert.ok(c.reason.includes(c.period.slice(0, 4)), c.caseId + ' year');
  }
  for (const q of live.quarantines.filter((x) => SPLIT.includes(x.ticker))) assert.ok(q.reason.includes(de(2458e6)) && (q.ticker !== 'VYLR' || q.reason.includes(de(905e6))), q.ticker);
});

for (const t of FIRMS) check(t + ': five quarters are the filed total revenue, growth changes as measured, same on every listing', () => {
  assert.ok(Math.abs(revGrowthLeg(fx[t]).pct - GROWTH[t][0]) < 0.01, 'vendor growth before: ' + revGrowthLeg(fx[t]).pct);
  for (const l of [t, ALIAS[t]].filter(Boolean)) {
    const { snapshot: s, events } = run(fx[l]);
    assert.deepEqual(s.timeseries.revenueQEnds.slice(0, 5), ENDS, l);
    assert.deepEqual(mio(s.timeseries.revenueQ), FILED[t].map((x) => Math.round(x * 1e3) / 1e3), l);
    const g = revGrowthLeg(s);
    assert.equal(g.basis, 'quarter', l);
    assert.ok(Math.abs(g.pct - GROWTH[t][1]) < 0.01, l + ' ' + g.pct);
    assert.equal(events.filter((e) => e.status === 'stale').length, 0, l + ' ' + JSON.stringify(events.filter((e) => e.status === 'stale')));
    if (YEARS[t]) assert.deepEqual(mio(s.annual.annualRev).filter((x) => x !== null), YEARS[t], l);
  }
});

check('UWMC: the hold already stored by earlier runs is replaced, not kept', () => {
  const s = structuredClone(fx.UWMC), i = s.timeseries.revenueQEnds.indexOf('2026-06-30');
  assert.equal(storedUwmcQ2.financialCorrection.caseId, 'uwmc-2026-06-30-revenueQ-20261024');
  assert.equal(storedUwmcQ2.value, null);
  s.timeseries.revenueQ[i] = structuredClone(storedUwmcQ2);
  assert.equal(v(run(s).snapshot.timeseries.revenueQ[i]), 888003000);
});

check('THC: gross profit without the one-off, operating income withheld with a reason, older quarters unchanged', () => {
  const { snapshot: s } = run(fx.THC);
  assert.deepEqual(mio(s.timeseries.grossProfitQ), [5631 - 983, 5628 - 984, 5368 - 961, (21310 - 3780) - (15783 - 2770), 5289 - 931]);
  assert.deepEqual(mio(s.timeseries.opIncQ), [null, null, null, 853, 889]);
  assert.match(s.timeseries.opIncQ[0].financialCorrection.reason, /646,0 Mio\. USD einmaligen Ertrag/);
});

check('VYLR and the four Corteva listings: quarantined; a changed packet keeps the hold and asks for a human', () => {
  for (const t of SPLIT) {
    const { snapshot: s, events } = run(fx[t]);
    assert.deepEqual(events.map((e) => e.status).filter((x) => x === 'quarantined' || x === 'stale'), ['quarantined'], t);
    assert.match(s.meta.financialDataIssue.reason, /Corteva/, t);
    for (const [change, what] of [[(x) => { x.timeseries.revenueQ[0].value = 905e6; }, 'quarter'], [(x) => { x.annual.annualRev[0].value = 9e9; }, 'year']]) {
      const other = structuredClone(fx[t]); change(other); const r = run(other);
      assert.ok(r.snapshot.meta.financialDataIssue, t + ' ' + what);
      assert.ok(r.events.some((e) => e.status === 'stale' && e.reasonCode === 'quarantine-fingerprint-changed'), t + ' ' + what);
    }
  }
});

check('DRVN and GSHD: held because the firm withdrew its statements; newer vendor figures do not lift the hold', () => {
  for (const [t, day] of [['DRVN', '03.11.2026'], ['GSHD', '09.11.2026']]) {
    const { snapshot: s, events } = run(fx[t]);
    assert.deepEqual(events.map((e) => e.status).filter((x) => x === 'quarantined' || x === 'stale'), ['quarantined'], t);
    const issue = s.meta.financialDataIssue;
    assert.ok(issue.reason.includes('hat am ' + day + ' mitgeteilt') && issue.reason.includes('nicht mehr gelten'), t);
    assert.ok(issue.sources.every((x) => /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\//.test(x.url) && x.page === 'Item 4.02' && x.quote), t);
    const next = structuredClone(fx[t]), ts = next.timeseries;
    ts.revenueQ = [{ value: 5e8 }, ...ts.revenueQ.slice(0, 4)]; ts.revenueQEnds = ['2026-09-30', ...ts.revenueQEnds.slice(0, 4)];
    const r = run(next);
    assert.ok(r.snapshot.meta.financialDataIssue, t + ' a new quarter keeps the hold');
    assert.ok(r.events.some((e) => e.status === 'stale' && e.reasonCode === 'quarantine-fingerprint-changed'), t + ' and asks for a human');
  }
});

check('filter rows of Vylor and Corteva show market cap but no ratio on the figures of the former group, with one reason', () => {
  if (PROVE_RED) require('../lib/financial-known-cases.js').table.quarantines = table.quarantines; // read once by the writer
  const { buildUniverse, validateUniverse } = require('../scripts/write-filter-universe.js');
  const rows = (list, tab) => buildUniverse({ snapshots: list.map((t) => applyFinancialCases(structuredClone(fx[t]), { table: tab }).snapshot),
    excluded: new Map(list.map((t) => [t, ['data-suspect']])), generatedAt: '2026-12-19T09:00:00Z' });
  const feed = rows([...SPLIT, 'THC'], table);
  assert.deepEqual(validateUniverse(feed, 1000), []);
  const NONE = ['g', 'g3', 'ps', 'evs', 'pe', 'fpe', 'dy', 'po', 'roe', 'fcf', 'fp', 'fq', 'r40', 'gm', 'd52', 'ath'];
  for (const r of feed.rows.filter((x) => x.t !== 'THC')) {
    assert.deepEqual(NONE.filter((k) => k in r), [], r.t);
    assert.ok(r.mc > 0, r.t);
    assert.equal(r.aus.filter((a) => / (wird|werden) nicht gezeigt, weil nicht geprüft ist, ob die Zahlen schon zur Firma nach der Aufspaltung gehören\.$/.test(a)).length, 1, r.t);
  }
  assert.ok(feed.rows.find((r) => r.t === 'CTVA').aus.includes('Umsatzwachstum, P/S, EV/Sales, P/E, Forward P/E, Dividendenrendite, Abstand zum 52-Wochen-Hoch, Ausschüttungsquote und Bruttomarge werden nicht gezeigt, weil nicht geprüft ist, ob die Zahlen schon zur Firma nach der Aufspaltung gehören.'));
  assert.ok(feed.rows.find((r) => r.t === 'THC').ps > 0, 'another held row keeps its ratios');
  // 1CTVA.MI as exported on 19.12.2026: its old quote had already emptied every price ratio, margin and payout still vanish. A row
  // without any ratio still names the growth: the reason must not depend on a ratio being left (Codex on #228).
  const split = (gone) => {
    const s = structuredClone(fx['1CTVA.MI']);
    for (const k of ['priceSales', 'enterpriseToRevenue', 'pe', 'forwardPE', 'dividendYield', 'fiftyTwoWeekHigh', ...gone]) delete s.metrics[k];
    return buildUniverse({ snapshots: [applyFinancialCases(s, { table }).snapshot], excluded: new Map([['1CTVA.MI', ['data-suspect']]]), generatedAt: '2026-12-19T09:00:00Z' })
      .rows[0].aus.filter((a) => a.includes('Aufspaltung'));
  };
  const why = ' nicht gezeigt, weil nicht geprüft ist, ob die Zahlen schon zur Firma nach der Aufspaltung gehören.';
  assert.deepEqual(split([]), ['Umsatzwachstum, Ausschüttungsquote und Bruttomarge werden' + why]);
  assert.deepEqual(split(['payoutRatio', 'returnOnEquity', 'grossMargin', 'fcfMarginTTM']), ['Umsatzwachstum wird' + why]);
});

check('filter rows of DRVN, GSHD and HUBG show no ratio on withdrawn statements, with one reason', () => {
  const { buildUniverse, validateUniverse } = require('../scripts/write-filter-universe.js');
  const list = [...WITHDRAWN, 'HUBG', 'THC'];
  const feed = buildUniverse({ snapshots: list.map((t) => run(fx[t]).snapshot), excluded: new Map(list.map((t) => [t, ['data-suspect']])), generatedAt: '2026-12-19T09:00:00Z' });
  assert.deepEqual(validateUniverse(feed, 1000), []);
  for (const t of [...WITHDRAWN, 'HUBG']) {
    const r = feed.rows.find((x) => x.t === t);
    assert.deepEqual(['g', 'g3', 'ps', 'evs', 'pe', 'po', 'roe', 'gm', 'fcf', 'fp', 'fq', 'r40'].filter((k) => k in r), [], t);
    assert.ok(r.mc > 0 && r.fpe > 0 && r.d52 < 0 && r.peSt === 'unbekannt', t);
    assert.equal(r.aus.filter((a) => a.startsWith('Umsatzwachstum, ') && a.endsWith(' werden nicht gezeigt, weil die Zahlen auf Abschlüssen beruhen, die die Firma zurückgezogen hat.')).length, 1, t);
  }
  assert.ok(feed.rows.find((r) => r.t === 'HUBG').dy > 0, 'the dividend yield stays');
  assert.ok(feed.rows.find((r) => r.t === 'THC').ps > 0, 'another row keeps its ratios');
  // A misspelt or non-true flag must not pass the table check: it would leave the ratios visible.
  for (const change of [q => { delete q.withdrawnFigures; q.withdrawnFigure = true; }, q => { q.withdrawnFigures = 'yes'; }]) {
    const broken = structuredClone(table); change(broken.quarantines.find(q => q.ticker === 'DRVN'));
    assert.throws(() => validateTable(broken), /withdrawnFigures/);
  }
});

check('a newer vendor quarter (31.12.2026) stays empty until it is read off the filing', () => {
  for (const t of FIRMS) {
    const s = structuredClone(fx[t]), ts = s.timeseries;
    ts.revenueQ = [{ value: 5e8 }, ...ts.revenueQ.slice(0, 4)]; ts.revenueQEnds = ['2026-12-31', ...ts.revenueQEnds.slice(0, 4)];
    const cell = run(s).snapshot.timeseries.revenueQ[0];
    assert.equal(v(cell), null, t); assert.equal(cell.financialMissing.reasonCode, 'period-after-coverage', t);
  }
});

const margin = (t, vendorOf = F.vendorUnlessCorrected) => {
  const s = run(fx[t]).snapshot;
  return F.chooseFcfMargin({ sec: fcf.sec[t] || null, vendor: vendorOf(fcf.vendor[t], s), newestQuarterEnd: '2026-09-30', today: '2026-12-19' });
};
check('THC: a 2026 year with the one-off stays empty and never leads the growth', () => {
  const s = structuredClone(fx.THC), a = s.annual, ts = s.timeseries;
  for (const [k, x] of Object.entries(a)) if (Array.isArray(x)) a[k] = [k.endsWith('Ends') ? '2026-12-31' : k === 'annualRev' ? { value: 24e9 } : null, ...x];
  ts.revenueQ = [{ value: 5.9e9 }, ...ts.revenueQ]; ts.revenueQEnds = ['2026-12-31', ...ts.revenueQEnds];
  const r = run(s).snapshot;
  assert.equal(v(r.annual.annualRev[0]), null); assert.equal(v(r.timeseries.revenueQ[0]), null);
  assert.notEqual(Math.round(revGrowthLeg(r).pct * 10) / 10, 12.6, 'never 24,000 against 21,310');
});

check('FCF margin: UWMC and CG take the SEC figure, TPG and the Italian listings stay empty as implausible, THC is unchanged', () => {
  const round = (c) => [c.value === null ? null : Math.round(c.value * 10) / 10, c.source];
  assert.deepEqual(['UWMC', 'CG', 'TPG'].map((t) => round(margin(t, (x) => x))), [[-122.5, 'yahoo-fts-ttm'], [-134.3, 'yahoo-fts-ttm'], [17.8, 'yahoo-fts-ttm']], 'before');
  assert.deepEqual(round(margin('UWMC')), [-51.3, 'sec-ttm']);
  assert.deepEqual(round(margin('CG')), [-61.1, 'sec-ttm']);
  for (const t of ['TPG', '1TPG.MI', '1CG.MI']) { const c = margin(t); assert.equal(c.value, null, t); assert.match(c.reason, /vendor-invalid-revenue/, t); }
  assert.deepEqual(round(margin('THC')), [15.0, 'sec-ttm']);
  // the SEC trailing revenue is the sum of the four filed quarters, an independent check of the cells above
  for (const t of ['UWMC', 'CG', 'THC']) assert.ok(Math.abs(fcf.sec[t].revenue / 1e6 - FILED[t].slice(0, 4).reduce((a, b) => a + b, 0)) < 1e-6, t);
});

check('FCF overlay: the rule also holds for stored packets that still carry the vendor quarters', () => {
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'board1222-')), dir = path.join(tmp, 'snapshots');
  try {
    fs.mkdirSync(dir);
    for (const t of ['UWMC', 'CG', 'TPG', '1TPG.MI', 'THC']) fs.writeFileSync(path.join(dir, t + '.json'), JSON.stringify(fx[t]));
    const cik = { UWMC: '0001783398', CG: '0001527166', THC: '0000070318' };
    fs.writeFileSync(path.join(tmp, 'sec.json'), JSON.stringify({ byCik: Object.fromEntries(Object.entries(cik).map(([t, c]) => [c, fcf.sec[t]])) }));
    fs.writeFileSync(path.join(tmp, 'vendor.json'), JSON.stringify({ byTicker: fcf.vendor }));
    const file = 'scripts/fcf-ttm-overlay.js';
    let code = fs.readFileSync(path.join(root, file), 'utf8');
    if (PROVE_RED) code = code.replace('applyFinancialCases(snap).snapshot', 'snap');
    process.env.FCF_TTM_SEC_STORE = path.join(tmp, 'sec.json'); process.env.FCF_TTM_VENDOR_STORE = path.join(tmp, 'vendor.json');
    const m = new (require('node:module'))(path.join(root, file), module); m.filename = path.join(root, file); m.paths = module.paths; m._compile(code, m.filename);
    m.exports.apply([dir], null, '2026-12-19');
    const out = (t) => { const s = JSON.parse(fs.readFileSync(path.join(dir, t + '.json'), 'utf8')), x = v(s.metrics.fcfMarginTTM); return [x === null ? null : Math.round(x * 10) / 10, s.meta.fcfMarginTTMReason || null]; };
    assert.deepEqual(['UWMC', 'CG', 'THC'].map((t) => out(t)[0]), [-51.3, -61.1, 15.0]);
    for (const t of ['TPG', '1TPG.MI']) { assert.equal(out(t)[0], null, t); assert.match(out(t)[1], /vendor-invalid-revenue/, t); }
    assert.equal(v(JSON.parse(fs.readFileSync(path.join(dir, 'TPG.json'), 'utf8')).timeseries.revenueQ[0]), 987656000, 'the overlay itself leaves the stored quarters alone');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

check('FCF margin: a missing or withheld quarter never brings the refuted vendor margin back', () => {
  const cell = (r) => (r && typeof r === 'object' ? r : { value: r });
  for (const t of ['UWMC', 'CG', 'TPG', '1CG.MI', '1TPG.MI']) {
    const revised = structuredClone(fx[t]); revised.timeseries.revenueQ[2] = { ...cell(revised.timeseries.revenueQ[2]), value: v(revised.timeseries.revenueQ[2]) + 1e5 };
    const newer = structuredClone(fx[t]); newer.timeseries.revenueQ = [{ value: 5e8 }, ...newer.timeseries.revenueQ]; newer.timeseries.revenueQEnds = ['2026-12-31', ...newer.timeseries.revenueQEnds];
    for (const [what, snap, end] of [['the vendor revised one quarter', revised, '2026-09-30'], ['new quarter, stored row older', newer, '2026-09-30'], ['new quarter, new row', newer, '2026-12-31']]) {
      const s = run(snap).snapshot;
      assert.ok(s.timeseries.revenueQ.slice(0, 4).some((r) => v(r) === null), t + ': one quarter is withheld');
      assert.equal(F.vendorUnlessCorrected({ ...fcf.vendor[t], end }, s).reason, 'vendor-invalid-revenue', t + ': ' + what);
    }
  }
});

check('vendorUnlessCorrected judges only listings the hand table corrected, on the row\'s own period', () => {
  const s = run(fx.TPG).snapshot, y = fcf.vendor.TPG, code = (x, snap = s) => F.vendorUnlessCorrected(x, snap)?.reason ?? null;
  assert.equal(code(y), 'vendor-invalid-revenue');
  assert.equal(code({ ...y, end: '2026-06-30', revenue: 5056229000 }), null, 'the four quarters of an older row are compared, not the newest');
  assert.equal(code({ ...y, end: '2026-06-30' }), 'vendor-invalid-revenue');
  assert.equal(code({ ...y, revenue: 5053824000 * 0.91 }), null, 'within ten percent');
  assert.equal(code({ ...y, revenue: 5053824000 * 0.89 }), 'vendor-invalid-revenue');
  assert.equal(code(y, fx.TPG), null, 'no correction');
  assert.equal(F.vendorUnlessCorrected(null, s), null);
  const failedRow = { ok: false, reason: 'vendor-no-ttm' }; assert.equal(F.vendorUnlessCorrected(failedRow, s), failedRow);
  const hole = structuredClone(s); hole.timeseries.revenueQ[2] = { value: null }; assert.equal(code(y, hole), 'vendor-invalid-revenue', 'a gap');
  const far = structuredClone(s); far.timeseries.revenueQEnds[3] = '2025-06-30'; assert.equal(code(y, far), 'vendor-invalid-revenue', 'not consecutive');
  const only = (keep, gaps) => { // CDR.WA: the one correction lies outside the row's own, partly read year
    const x = structuredClone(s); x.timeseries.revenueQ = x.timeseries.revenueQ.map((r, i) => (gaps.includes(i) ? { value: null } : i === keep ? r : { value: r.value })); return x;
  };
  assert.equal(code(y, only(4, [1])), null, 'a correction outside the partly read year');
  assert.equal(code(y, only(3, [1])), 'vendor-invalid-revenue', 'inside it');
  assert.equal(code(y, only(4, [0, 1, 2, 3])), 'vendor-invalid-revenue', 'none of the four read: the series counts');
  const small = structuredClone(hole); for (const r of small.timeseries.revenueQ) if (r?.financialCorrection) r.financialCorrection.originalNativeValue = r.financialCorrection.replacementNativeValue * 1.05;
  assert.equal(code(y, small), null, 'a gap beside corrections below ten percent proves nothing');
  const zero = structuredClone(hole); for (const r of zero.timeseries.revenueQ) if (r?.financialCorrection) r.financialCorrection.originalNativeValue = 0;
  assert.equal(code(y, zero), null, 'a vendor zero is a gap in its quarters, not a wrong trailing sum');
  const usd = structuredClone(s); usd.meta.fxRateApplied = 0.5; usd.timeseries.revenueQ = usd.timeseries.revenueQ.map((r) => ({ ...r, value: r.value * 0.5 }));
  assert.equal(code({ ...y, revenue: 5053824000 }, usd), null, 'compared in the reporting currency');
});

assert.equal(sha(LIVE), before, 'live table unchanged');
console.log(`hand-table-board-20261222: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
