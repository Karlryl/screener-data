'use strict';
// Run standalone: node tests/official-parts.test.js (exit 0 green, 1 red).
// Adapters of W17 step 6 (lib/official-parts.js) and the edges of scripts/official-snapshot-shadow.js. The whole chain on real
// firms runs in tests/official-poison.test.js; the fixture here is the same.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const ROOT = path.join(__dirname, '..');
const { BOARD_WORDS, boardSector, applyRounding, roundingByFirm, newestEmpty, trackBasis } = require('../lib/official-parts.js');
const { indexSicMap } = require('../lib/sic-sector.js');
const { route } = require('../src/scoring/router.js');
const { trackOf } = require('../src/scoring/score.js');
const formulas = require('../src/scoring/formulas/index.js');
const { officialSnapshot } = require('../lib/official-snapshot.js');
const { STAMP } = require('../lib/official-record.js');
const { basisCounts, checkoutOf, newestOf, recorded } = require('../scripts/official-snapshot-shadow.js');
const F = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures/official-poison/firms.json.gz'))));
const INDEX = indexSicMap(JSON.parse(fs.readFileSync(path.join(ROOT, 'configs/sic-board-map.json'), 'utf8')));
const statementsOf = (ticker) => F.statements.find((s) => s.cik === F.size.find((r) => r.ticker === ticker).cik);
const copy = structuredClone;

let failed = 0;
const check = (name, fn) => { try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + e.message); } };

check('the rounding list names one listing of a firm, and its corrections reach every listing', () => {
  // ResMed: the list names RSMDF, so RMD kept an operating margin that the rule empties.
  const rows = [{ line: 'operatingIncome' }], ciks = { RMD: '0000943819', RSMDF: '0000943819', AAA: '0000000001' }, by = (list) => roundingByFirm(new Map(list), (t) => ciks[t]);
  assert.equal(by([['RSMDF', rows]]).get(ciks.RMD), rows);
  assert.equal(by([['0000000002', rows]]).get('0000000002'), rows, 'a firm without a listing stands there under its CIK');
  assert.throws(() => by([['ZZZ', rows]]), /no firm is known for ZZZ/);
  assert.throws(() => by([['RSMDF', rows], ['RMD', rows]]), /under two names/);
});

check('a list is looked up by listing only where it has every listing of a firm; corrections and holds go by firm', () => {
  // A new lookup by listing turns this red: say here why it may, or look the list up by CIK.
  const whole = 'a report with a row for every listing', price = 'a price belongs to the listing', self = 'built in the script from its own rows';
  const allowed = {
    'scripts/official-admission-report.js': { 'data.size': whole, 'data.listed': whole, 'data.sector': whole, 'data.earlier': 'the CIK of a listing at an earlier day', today: self },
    'scripts/official-cash-balance.js': { out: self, listings: whole, listed: 'the CIK of a listing', sizes: whole },
    'scripts/official-corpus.js': { 'earnings.firms': whole, closes: price, cashOf: 'its own row for each listing; the figures in it come from the firm' },
    'scripts/official-eps-report.js': { firms: self, covers: whole },
    'scripts/official-export-check.js': { held: 'excluded.json names every listing that is left out, by itself or as the other line of a firm', records: whole },
    'scripts/official-poison-run.js': { mixed: self, none: self },
    'scripts/official-snapshot-shadow.js': { out: self, admission: whole, cikOf: 'the CIK of a listing', size: whole, dates: whole, records: self, b: self, row: self },
    'scripts/official-store-pack.js': { sizes: whole, eps: whole, rows: whole, before: whole, size: whole, cikOf: 'the CIK of a listing' },
    'scripts/sec-official-shares-report.js': { 'data.byTicker': 'the CIK of a listing' },
    'lib/official-registrant.js': { earlier: 'the CIK of a listing at an earlier day' },
  };
  const name = '(?:ticker|t|[a-z]+\\.(?:meta\\.)?ticker)', lookup = new RegExp(`([A-Za-z_$][\\w$]*(?:\\.[\\w$]+|\\[[^\\]]{1,40}\\])*)(?:\\.get\\(${name}\\)|\\[${name}\\])`, 'g');
  const files = ['scripts', 'lib'].flatMap((dir) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => /^(?:official-|sec-official-|filed-precision).*\.js$/.test(f)).map((f) => `${dir}/${f}`));
  const found = files.flatMap((f) => [...new Set([...fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^\s*(?:\/\/|\*).*$/gm, '').matchAll(lookup)].map((m) => m[1]))].map((list) => `${f} ${list}`));
  assert.deepEqual(found.filter((x) => { const [f, list] = x.split(' '); return !allowed[f]?.[list]; }), []);
  assert.ok(found.length > 25, 'the search finds the lookups: ' + found.length);
});

check('every board has words that the router leads back to it, and nothing else in them', () => {
  assert.deepEqual(Object.keys(BOARD_WORDS).sort(), Object.keys(formulas).filter((k) => formulas[k]?.axes).sort());
  for (const [board, [sector, industry]] of Object.entries(BOARD_WORDS)) {
    // With a gross profit of zero and no revenue in a quarter the router would leave out a lender or a vehicle by its industry word.
    const s = { meta: { sector, industry }, annual: { annualRev: [{ value: 5 }], annualGP: [{ value: 0 }], annualNetIncome: [{ value: 5 }] }, timeseries: { revenueQ: [{ value: -1 }] } };
    const r = route(s); assert.deepEqual([r.action, r.formulaId], ['route', board], board);
  }
});
check('the words of the industry code stay when they lead to the admitted board', () => {
  const s = boardSector({ board: 'semiconductors', basis: 'industry-code', sic: '3674', source: 'x' }, INDEX);
  assert.deepEqual([s.state, s.industry, s.sic, s.openExclusion], ['mapped', 'Semiconductors', '3674', null]);
});
check('another board of the annual report wins over the code; no board gives no words; an unknown board stops', () => {
  const s = boardSector({ board: 'consumer-discretionary', basis: 'annual-report', sic: '3674', source: 'read' }, INDEX);
  assert.deepEqual([s.sector, s.industry, s.industryExact, s.state], ['Consumer Cyclical', 'Board from the admission', false, 'mapped']);
  assert.match(s.mapVersion, /annual-report/);
  for (const none of [undefined, null, {}, { board: null, sic: '3674' }]) assert.deepEqual((({ sector, state }) => [sector, state])(boardSector(none, INDEX)), [null, 'ungeklaert']);
  assert.throws(() => boardSector({ board: 'banks', sic: '6021' }, INDEX), /unknown board/);
});
check('every admitted firm of the fixture reaches its own board through the loader', () => {
  for (const a of F.admission.filter((r) => r.admitted)) {
    const statements = statementsOf(a.ticker), { snapshot } = officialSnapshot(F.raw[a.ticker], { statements, fx: { rates: { CAD: { ok: true, currency: 'CAD', usdPerUnit: 0.7, source: 'ecb', rateDate: F.asOf, ageDays: 0 } } }, sector: boardSector(a.evidence.board, INDEX), listing: { ticker: a.ticker, cik: a.cik, source: 'SEC company_tickers.json', asOf: F.asOf } });
    assert.equal(route(snapshot).formulaId, a.evidence.board.board, a.ticker);
  }
});

const change = (more) => ({ ticker: 'NEE', line: 'capex', kind: 'quarter', change: 'emptied', why: 'precision-unknown:rows-not-carried', ...more });
check('rounding: a quarter is emptied with its reason, the amount stays for a sum, the input is not changed', () => {
  const s = statementsOf('AAPL'), before = JSON.stringify(s), q = s.quarters[1];
  const r = applyRounding(s, [change({ line: 'revenue', end: q.end, amount: String(q.revenue.value), why: 'rounding-uncertainty-too-large' })]);
  assert.deepEqual([r.emptied, r.notAdded, JSON.stringify(s) === before], [1, 0, true]);
  assert.deepEqual([r.statements.quarters[1].revenue.value, r.statements.quarters[1].revenue.derived, r.statements.quarters[1].revenue.reason], [null, q.revenue.value, 'rounding:rounding-uncertainty-too-large']);
  assert.equal(applyRounding(s, undefined).statements, s);
});
check('rounding: twelve months of investments take the free cash flow with them', () => {
  const s = F.statements.find((x) => Number.isFinite(x.derived?.ttm?.capex?.value) && Number.isFinite(x.derived.ttm.freeCashFlow?.value)), c = s.derived.ttm.capex;
  const { ttm } = applyRounding(s, [change({ kind: 'twelve-months', end: c.end, amount: String(c.value) })]).statements.derived;
  assert.deepEqual([ttm.capex.value, ttm.freeCashFlow.value], [null, null]); assert.match(ttm.freeCashFlow.reason, /^rounding:.*\(capex\)$/);
});
check('rounding: a calculated gross profit is emptied in its quarter alone, and with its margin in the twelve months', () => {
  const s = copy(statementsOf('AAPL')), q = s.quarters[0].grossProfit, c = s.derived.ttm.grossProfit, raw = F.raw.AAPL;
  // Apple prints its gross profit; marked as calculated the cell has the form of Alphabet's or Meta's.
  Object.assign(q, { calculated: true, derivation: 'revenue-less-cost-of-revenue', terms: [{ value: q.value + 1 }, { value: 1 }] }); c.calculated = true;
  const load = (changes) => officialSnapshot(raw, { statements: applyRounding(s, changes).statements }), at = (r) => [r.snapshot.timeseries.grossProfitQ[0]?.value ?? null, Number.isFinite(r.snapshot.metrics.grossMargin?.value)];
  assert.deepEqual(at(load([])), [q.value, true]);
  const quarter = load([change({ line: 'grossProfit', end: s.quarters[0].end, amount: String(q.value) })]), year = load([change({ line: 'grossProfit', kind: 'twelve-months', end: c.end, amount: String(c.value) })]);
  assert.deepEqual([at(quarter), at(year)], [[null, true], [q.value, false]]);
  assert.match(quarter.empty['timeseries.grossProfitQ[0]'], /rounding:precision-unknown/);
});
check('rounding: a list of another run stops, a figure it would add is only counted', () => {
  const s = statementsOf('AAPL'), q = s.quarters[1], row = change({ line: 'revenue', end: q.end, amount: String(q.revenue.value) });
  assert.throws(() => applyRounding(s, [{ ...row, amount: '1' }]), /does not fit/); assert.throws(() => applyRounding(s, [{ ...row, end: '1999-12-31' }]), /does not fit/);
  assert.throws(() => applyRounding(s, [{ ...row, kind: 'year' }]), /does not fit/); assert.throws(() => applyRounding(s, [{ ...row, change: 'other' }]), /unknown change/);
  assert.deepEqual((({ emptied, notAdded }) => [emptied, notAdded])(applyRounding(s, [{ ...row, change: 'filled' }])), [0, 1]);
});

const SNAP = { annual: { annualRev: [{ value: 9 }, { value: 8 }], annualFCF: [null, { value: 5 }], annualFCFEnds: [null, '2025-05-31'], annualOCF: [{ value: 3 }, { value: 2 }], annualRnD: [null, 4], annualOpInc: [null, null],
  annualNetIncome: [{ value: 1 }, { value: 1 }], annualBalance: [{ totalCash: null, totalAssets: 7 }, { totalCash: 6, totalAssets: 7 }] }, timeseries: { revenueQ: [{ value: null }, { value: 3 }] } };
check('an empty newest period with an older figure behind it is found, in every form of a series', () => {
  assert.deepEqual(newestEmpty(SNAP).sort(), ['annual.annualBalance.totalCash', 'annual.annualFCF', 'annual.annualRnD', 'timeseries.revenueQ']);
});
check('what the split into tracks rests on is named', () => {
  const with_ = (o) => ({ ...SNAP, annual: { ...SNAP.annual, ...o } });
  assert.equal(trackBasis(SNAP, 'FCF'), 'only-an-older-year'); assert.equal(trackBasis(with_({ annualFCF: [{ value: 1 }] }), 'FCF'), 'only-the-year');
  assert.equal(trackBasis(with_({ annualFCF: [] }), 'FCF'), 'only-operating-cash-flow'); assert.equal(trackBasis(with_({ annualFCF: [], annualOCF: [] }), 'FCF'), 'no-figure');
  assert.equal(trackBasis(with_({ annualOCF: [{ value: -3 }] }), 'FCF'), 'only-an-older-year', 'the operating cash flow of a year is no proof for the twelve months');
  for (const value of [1, -1]) assert.equal(trackBasis({ ...SNAP, officialRecord: STAMP, freeCashFlowSign: { value, end: '2026-08-31' } }, 'FCF'), 'newest');
  assert.equal(trackBasis(SNAP, 'OpInc'), 'net-income'); assert.equal(trackBasis(with_({ annualNetIncome: [null, { value: 1 }] }), 'OpInc'), 'only-an-older-year'); assert.equal(trackBasis(with_({ annualNetIncome: [] }), 'OpInc'), 'no-figure');
  assert.equal(trackBasis(SNAP, 'none'), 'not-used');
  assert.equal(trackBasis(with_({ annualOpInc: [{ value: 0 }], annualNetIncome: [] }), 'OpInc'), 'zero-operating-income');
  assert.equal(trackBasis(with_({ annualOpInc: [{ value: 0 }], annualNetIncome: [{ value: -1 }] }), 'OpInc'), 'net-income');
});

check('the reason of an empty newest figure is found, an older one beside it is named', () => {
  const r = { snapshot: SNAP, empty: { 'annual.annualFCF[0]': 'statements:capex:x', 'annual.annualBalance[0].totalCash': 'y', 'annual.annualOpInc[]': 'no-official-row' } };
  assert.deepEqual(newestOf(r, 'annual.annualFCF[].value'), { has: false, older: true, reason: 'statements:capex:x' }); assert.deepEqual(newestOf(r, 'annual.annualRev[].value'), { has: true });
  assert.deepEqual(newestOf(r, 'annual.annualBalance[].totalCash'), { has: false, older: true, reason: 'y' }); assert.equal(newestOf(r, 'annual.annualOpInc[].value').reason, 'no-official-row');
  assert.equal(newestOf(r, 'meta.country').reason, 'not-in-the-record');
});
check('the recorder names every leaf that is read and changes nothing', () => {
  const seen = new Set(), s = recorded(SNAP, '', seen);
  assert.equal(trackOf(s, { splitMetric: 'FCF' }), trackOf(SNAP, { splitMetric: 'FCF' })); assert.ok(seen.has('annual.annualFCF[].value') && seen.has('annual.annualOCF[].value') && ![...seen].some((p) => /annualRnD/.test(p)));
});

const SCRIPT = path.join(ROOT, 'scripts/official-snapshot-shadow.js'), start = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], { encoding: 'utf8' });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'official-parts-')), need = ['--snapshots', dir, '--statements', dir, '--dates', dir, '--size', dir, '--admission', dir, '--ciks', path.join(dir, 'c.json'), '--as-of', '2026-12-19'];
check('the script writes into no checkout and says when an input is missing', () => {
  const inside = start(...need, '--out', path.join(ROOT, 'outputs', 'zz-official-shadow'));
  assert.equal(inside.status, 2); assert.match(inside.stderr, /outside every repository/); assert.ok(!fs.existsSync(path.join(ROOT, 'outputs', 'zz-official-shadow')));
  assert.equal(checkoutOf(ROOT), ROOT); assert.equal(checkoutOf(dir), null);
  assert.equal(start(...need).status, 2); assert.equal(start('--unknown', 'x').status, 2);
  const missing = start(...need, '--out', path.join(dir, 'out'));
  assert.equal(missing.status, 1); assert.match(missing.stderr, /listings\.json/); assert.ok(fs.existsSync(path.join(dir, 'out', 'NOT-CURRENT.txt')));
});
fs.rmSync(dir, { recursive: true, force: true });

check('the count of the margin trajectory keeps apart: no quarters, no newest margin, all kept, shortened, none left', () => {
  const v = (...a) => a.map((x) => (x === null ? null : { value: x })), mark = 'not-proven-on-one-basis-with-the-newest-quarter:';
  const firm = (op, { rev = op.map(() => 100), why = {}, year = 1, net = null } = {}) => ({ snapshot: { timeseries: { opIncQ: v(...op), revenueQ: v(...rev) }, annual: { annualOpInc: v(year), annualNetIncome: v(net) } }, empty: Object.fromEntries(Object.entries(why).map(([i, w]) => [`timeseries.opIncQ[${i}]`, w])) });
  const cut = (w, ...at) => ({ why: Object.fromEntries(at.map((i) => [i, mark + w])) });
  assert.deepEqual(basisCounts([{ snapshot: { timeseries: {} }, empty: {} }, firm([]), firm([null, 4]), firm([5, 4], { rev: [0, 100] }), firm([5, 4, 3, 2, 1]), firm([5, 4, 3, 2, 1, null], cut('no-quarter-of-a-year-ago', 5)),
    firm([5, null], { ...cut('year-ago-moved', 1), year: -9 }), firm([-5, null], { ...cut('year-ago-moved', 1), year: -9 }), firm([5, null], { why: { 1: 'statements:x' } }),
    // The loss stands in the net income alone; and a loss with one quarter that the rule did not cut.
    firm([5, null], { ...cut('year-ago-moved', 1), year: null, net: -9 }), firm([5, null], { why: { 1: 'statements:x' }, year: -9 })]),
  { noQuarters: 2, noNewestMargin: 2, keptAll: 1, keptQuarters: { 1: 5, 5: 2 }, lossYearOneQuarter: { newestPositive: 2, newestNegative: 1 }, shortened: { 'no-quarter-of-a-year-ago': 1 }, without: { 'year-ago-moved': 3, 'no-older-quarter-with-a-figure': 2 } });
  // Real records without the mark of the year before: the count has to know the reason as the loader writes it.
  const unmarked = (s) => ({ ...s, quarters: (s.quarters || []).map((q) => Object.fromEntries(Object.entries(q).map(([k, c]) => { if (!c || typeof c !== 'object') return [k, c]; const { yearAgo, ...rest } = c; return [k, rest]; }))) });
  const real = basisCounts(F.statements.map((statements) => officialSnapshot({}, { statements: unmarked(statements) })));
  assert.ok(real.without['statements-without-this-check'] > 0, JSON.stringify(real));
});

// scripts/official-cash-balance.js is a shadow writer itself; tests/official-cash-balance.test.js guards that nothing uses it.
const OWN = ['scripts/official-cash-balance.js', 'lib/official-parts.js', 'scripts/official-snapshot-shadow.js', 'scripts/official-poison-run.js', 'tests/official-parts.test.js', 'tests/official-poison.test.js',
  'scripts/official-store-build.js', 'tests/official-store.test.js']; // the daily store: off, run by official-store.yml only
const usersOf = (files) => [...files].filter(([f, src]) => !OWN.includes(f) && /official-(?:parts|snapshot-shadow|poison-run)(?:\.js)?['"`\s]/.test(src)).map(([f]) => f);
// W17 switch: the two places that take the records over; in the daily run only behind the switch.
const SWITCH = ['.github/workflows/daily-pull.yml', 'scripts/official-corpus.js'], PROOF = 'scripts/official-poison-export.js'; // the proof is run by hand, never by a workflow
check('nothing in scoring, export or the daily run uses the shadow, except the switch', () => {
  const ls = spawnSync('git', ['ls-files', '-z', '--', '*.js', '*.mjs', '*.cjs', '*.yml', 'package.json', ':!tests'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  assert.equal(ls.status, 0);
  const files = new Map(ls.stdout.split('\0').filter(Boolean).map((f) => [f, path.join(ROOT, f)]).filter(([, p]) => fs.existsSync(p)).map(([f, p]) => [f, fs.readFileSync(p, 'utf8')]));
  for (const f of ['src/scoring/run-screener.js', 'pull-yahoo.js', '.github/workflows/daily-pull.yml']) assert.ok(files.has(f), f);
  assert.deepEqual(usersOf(files).filter((f) => !SWITCH.includes(f) && f !== PROOF), []);
  const steps = files.get(SWITCH[0]).replace(/\r\n/g, '\n').split(/\n(?= {6}- )/).filter((s) => /official-(?:parts|snapshot-shadow|poison-run)/.test(s));
  assert.equal(steps.length, 1); assert.match(steps[0], /\n {8}if: env\.W17_SWITCH == '1'\n/);
  assert.match(files.get(SWITCH[0]), /\n {6}W17_SWITCH: '0'\n/, 'the switch is off');
  assert.deepEqual([...files].filter(([f, text]) => f !== PROOF && text.includes('official-poison-export')).map(([f]) => f), []);
  assert.deepEqual(usersOf(new Map([['src/a.js', "require('../lib/official-parts.js')"], ['.github/workflows/b.yml', 'run: node scripts/official-snapshot-shadow.js --out x']])), ['src/a.js', '.github/workflows/b.yml']);
});

console.log(failed ? failed + ' FAILED' : 'all green');
process.exit(failed ? 1 : 0);
