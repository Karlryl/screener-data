'use strict';
// 28.12.2026: trailing revenues the filings refute stand in one checked table (configs/refuted-figures.json). A row acts on its listings, its period and
// its amount only. The automatic rule that came before was refused in review; each case of that review is a test here: an amended annual report, equal
// margins on both bases, a missing balance-sheet tag, a second small sale, an amount of another period, a repaired BILL, a foreign listing alone.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'refuted-'));
process.env.FCF_TTM_SEC_STORE = path.join(tmp, 'sec.json');
process.env.FCF_TTM_VENDOR_STORE = path.join(tmp, 'vendor.json');
process.env.RUN_DATE_UTC = '2026-12-30';
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const R = require('../lib/refuted-figures.js');
const D = require('../lib/scope-detect.js');
const T = require('../lib/fcf-ttm.js');
const O = require('../scripts/fcf-ttm-overlay.js');
const F = require('../scripts/write-filter-universe.js');
const { report, scan } = require('../scripts/refuted-figures-report.js');
const { prepareSnapshot } = require('../lib/yahoo-q4-known-cases.js');
const bill = require('./fixtures/hand-table-bill-20261228.json');

const M = 1e6, RATIOS = ['priceSales', 'enterpriseToRevenue'], ALL = ['fcfMarginTTM', ...RATIOS];
const row = (t) => R.rowsFor(t)[0];
const DAY = '2026-12-30';
const entry = (revenue, end, o = {}) => { const ocf = o.ocf ?? revenue * 0.12, capex = o.capex ?? revenue * 0.02; return { ok: true, end, ocf, capex, revenue, fcf: ocf - capex, margin: (ocf - capex) / revenue * 100, ...o }; };
const packet = (ticker, revenue, end, o = {}) => ({ meta: { ticker, name: o.name || ticker, fetchedAt: '2026-12-26T00:00:00Z' }, timeseries: { revenueQEnds: end ? [end] : [] },
  metrics: { revenueTTM: { value: revenue }, priceSales: { value: 1.6, asOf: '2026-12-26' }, enterpriseToRevenue: { value: 2.1 }, grossMargin: { value: 60 }, ebitdaMargins: { value: 20 } } });
/** One run of the overlay on packets, stores by CIK and by ticker. */
function run(snaps, sec = {}, vendor = {}, day = DAY) {
  const dir = path.join(tmp, 'snaps'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
  fs.writeFileSync(process.env.FCF_TTM_SEC_STORE, JSON.stringify({ byCik: sec })); fs.writeFileSync(process.env.FCF_TTM_VENDOR_STORE, JSON.stringify({ byTicker: vendor }));
  for (const s of snaps) fs.writeFileSync(path.join(dir, s.meta.ticker + '.json'), JSON.stringify(s));
  const counts = O.apply([dir], null, day);
  return { counts, out: Object.fromEntries(snaps.map((s) => [s.meta.ticker, JSON.parse(fs.readFileSync(path.join(dir, s.meta.ticker + '.json'), 'utf8'))])) };
}
const shown = (s, fields = ALL) => fields.map((f) => (s.metrics[f] && typeof s.metrics[f].value === 'number' ? Math.round(s.metrics[f].value * 100) / 100 : null));
const reasons = (s) => [...new Set(Object.values(s.metrics).map((m) => m && m.financialMissing && m.financialMissing.reason).filter(Boolean))];
const altered = (t, change) => { const c = structuredClone(R.TABLE), r = c.rows.find((x) => x.listings.includes(t)); change(r, c); return c; };

test('the table proves itself: filed amounts give the refuted sum, every right revenue is more than 2 % away', () => {
  assert.doesNotThrow(() => R.validate(R.TABLE));
  for (const r of R.TABLE.rows) {
    const p = r.parts; assert.equal(p.year - p.prior + p.months, r.revenue, r.firm);
    if (p.soldMonths !== undefined) assert.equal(r.right[0].revenue, p.year + (p.leftOutBefore || 0) - p.priorFirstPrint + p.months + p.soldMonths, r.firm + ': with the sold business until it left');
    for (const n of [p.year, p.prior, p.months, p.priorFirstPrint].filter((x) => x && r.sources[0].page.startsWith('us-gaap:'))) assert.ok(r.sources[0].quote.includes(': ' + n + ' ('), r.firm + ': the amount stands in its quote ' + n);
  }
  for (const [t, change, why] of [['MYE', (r) => { r.right[0].revenue = r.revenue * 0.985; }, /within 2 %/], ['CERT', (r) => { r.parts.months += 1000; }, /not the refuted revenue/],
    ['CERT', (r) => { r.sources = r.sources.slice(0, 1); }, /sources/], ['MIDD', (r) => { r.fields.push('fcfMarginTTM'); }, /fits/], ['BILL', (r) => { r.yearLeg.revenue += 1; }, /yearLeg/],
    ['ZD', (r) => { r.why += ' –'; }, /dash/], ['ZD', (r) => { r.listings.push('ZD'); }, /twice/]]) assert.throws(() => R.validate(altered(t, change)), why);
});

test('every row empties exactly its fields of its listings, with one German sentence', () => {
  for (const r of R.TABLE.rows) {
    const fields = r.fields, e = entry(r.revenue, r.end);
    const { out, counts } = run(r.listings.map((t) => packet(t, r.revenue, r.end)), { [r.cik]: { tickers: [r.listings[0]], ...e } }, Object.fromEntries(r.listings.map((t) => [t, e])));
    assert.equal(counts.refuted.length, r.listings.length, r.firm);
    for (const t of r.listings) {
      for (const f of [...ALL, 'grossMargin', 'ebitdaMargins']) assert.equal(typeof (out[t].metrics[f] || {}).value === 'number', !fields.includes(f), `${t} ${f}`);
      const why = reasons(out[t]); assert.equal(why.length, 1, t); assert.match(why[0], / (wird|werden) nicht gezeigt, weil /); assert.doesNotMatch(why[0], /[–—]|undefined/);
      for (const f of Object.keys(R.NAMES)) assert.equal(why[0].split(' nicht gezeigt')[0].includes(R.NAMES[f]), fields.includes(f), `${t} names ${f}`);
    }
  }
});

test('another firm with the same revenue keeps every figure (Marriott and Resideo 7,581.0, Vistra 20,588 and Aptiv 20,590)', () => {
  const snaps = [['MAR', 7581000192], ['MAQ.DE', 7581000192], ['MAR.VI', 7581000192], ['VST', 20588e6], ['0V6.DE', 20588e6], ['1VST.MI', 20588e6]].map(([t, v]) => packet(t, v, '2026-09-30'));
  const { out, counts } = run(snaps, {}, Object.fromEntries(snaps.map((s) => [s.meta.ticker, entry(s.metrics.revenueTTM.value, '2026-09-30')])));
  for (const s of snaps) assert.deepEqual(shown(out[s.meta.ticker]), [10, 1.6, 2.1], s.meta.ticker);
  assert.deepEqual(counts.refuted, []);
});

test('a foreign listing is judged without the packet of the US listing', () => {
  const r = row('MBY.DE'), { out } = run([packet('MBY.DE', r.revenue, '2026-09-30')], {}, { 'MBY.DE': entry(r.revenue, '2026-09-30') });
  assert.deepEqual(shown(out['MBY.DE']), [10, null, null], 'margin stays, both ratios are empty');
});

test('another amount is another figure, in the same period and in a later one', () => {
  // ZD, later: the packet already has March 2027 with 1,400 m, near the refuted 1,420.8 m of September 2026.
  assert.deepEqual(shown(run([packet('ZD', 1400 * M, '2027-03-31')], { '0001084048': entry(1300 * M, '2026-12-31', { tickers: ['ZD'] }) }, {}, '2027-05-10').out.ZD), [10, 1.6, 2.1]);
  assert.deepEqual(shown(run([packet('ZD', 1360849000, '2026-09-30')], {}, { ZD: entry(1360849000, '2026-09-30') }).out.ZD), [10, 1.6, 2.1], 'the right revenue');
  assert.deepEqual(shown(run([packet('MYE', 838396000, '2026-09-30')]).out.MYE), [null, 1.6, 2.1], 'nearest right revenue of the table, 2.3 % away');
  assert.deepEqual(shown(run([packet('ZD', 1360849000, null)]).out.ZD, RATIOS), [1.6, 2.1], 'the right revenue without a quarter end');
  // Near is not the same: 0.001 % beside the refuted sum needs its quarter, only the sum itself does not.
  assert.deepEqual([1.00001, 1 + 5e-7].map((k) => shown(run([packet('ZD', 1420822000 * k, '2027-03-31')]).out.ZD, RATIOS)), [[1.6, 2.1], [null, null]]);
  assert.deepEqual(['2026-09-30', '2027-03-31'].map((end) => shown(run([packet('ZD', 1420822000 * 1.003, end)]).out.ZD, RATIOS)), [[null, null], [1.6, 2.1]], 'a rounded sum in its own quarter');
});

test('the refuted sum stays empty beside a newer, an older and no quarter end; the sentence keeps the period of the row', () => {
  for (const r of R.TABLE.rows) for (const end of ['2026-12-31', '2027-03-31', '2026-03-31', null]) {
    const { out } = run(r.listings.map((t) => packet(t, r.revenue * (1 + 3e-8), end)), {}, {}, '2027-02-15');
    for (const t of r.listings) {
      for (const f of [...RATIOS, 'grossMargin', 'ebitdaMargins']) assert.equal(out[t].metrics[f].value === null, r.fields.includes(f), `${t} ${f} beside ${end}`);
      const why = reasons(out[t]); assert.equal(why.length, 1, t); assert.ok(r.reason || why[0].includes('bis ' + r.end.split('-').reverse().join('.')), `${t}: ${why[0]}`);
    }
  }
  for (const [t, v] of [['MAR', 7581000192], ['VST', 20588e6]]) for (const end of ['2026-12-31', null]) assert.deepEqual(shown(run([packet(t, v, end)]).out[t], RATIOS), [1.6, 2.1], t);
});

test('packet of Hecla of 06.08.2026: its quarter list was one report ahead of its revenue; that pattern keeps the whole firm empty', () => {
  const r = row('ZD'), right = { ...entry(1360849000, '2026-12-31'), tickers: ['ZD'] }, now = entry(r.revenue, r.end, { tickers: ['ZD'] });
  for (const [sec, vendor, fcf] of [[now, now, null], [right, now, 10], [right, right, 10]]) { // stores: both old, SEC new, both new
    const s = run([packet('ZD', r.revenue, '2026-12-31')], { [r.cik]: sec }, { ZD: vendor }, '2027-02-15').out.ZD; assert.deepEqual(shown(s), [fcf, null, null]);
    assert.ok(reasons(s).some((x) => /^(FCF-Marge, )?P\/S und EV\/Sales werden nicht gezeigt, weil .* bis 30\.09\.2026 zwei Abgrenzungen mischt/.test(x)), reasons(s).join());
  }
  assert.deepEqual(shown(run([packet('ZD', 1360849000, '2026-12-31')], { [r.cik]: right }, { ZD: right }, '2027-02-15').out.ZD), [10, 1.6, 2.1], 'pulled again');
});

test('an amended annual report that moves the year by 1,000 USD does not bring the refuted margin back (Certara)', () => {
  const r = row('CERT'), rev = r.revenue + 1000, { out } = run([packet('CERT', r.revenue, r.end)], { [r.cik]: entry(rev, r.end, { tickers: ['CERT'], ocf: 81229000, capex: 29748000 }) }, { CERT: entry(r.revenue, r.end) });
  assert.deepEqual(shown(out.CERT), [null, null, null]);
});

test('a vendor that repairs the revenue alone still divides the cash flow of the whole firm by it; the revenue that fits passes; an older period fills no gap', () => {
  const r = row('REZI'), sec = { [r.cik]: entry(r.revenue, r.end, { tickers: ['REZI'], ocf: 303 * M, capex: 135 * M }) }, at = (rev, end) => run([packet('REZI', rev, end)], sec, { REZI: entry(rev, end, { ocf: 303 * M, capex: 135 * M }) }).out.REZI;
  const alone = run([packet('REZI', 2900 * M, '2026-09-30')], {}, { REZI: entry(2900 * M, '2026-09-30') }).out.REZI;
  assert.deepEqual(shown(alone), [null, 1.6, 2.1]); assert.match(reasons(alone)[0], /^FCF-Marge wird nicht gezeigt, weil Umsatz und Geldfluss der zwölf Monate bis 03\.10\.2026 nicht auf derselben Grundlage berichtet sind\.$/);
  assert.deepEqual(shown(at(6911 * M, '2026-09-30')), [2.43, 1.6, 2.1]);
  assert.equal(shown(at(7472 * M, '2026-06-30'))[0], null);
});

const doc = (lines) => ({ facts: { 'us-gaap': Object.fromEntries(Object.entries(lines).map(([k, a]) => [k, { units: { USD: a.map(([start, end, val, filed, form]) => ({ ...(start ? { start } : {}), end, val: val * M, filed, form })) } }])) } });
const REV = 'RevenueFromContractWithCustomerExcludingAssessedTax', OCF = 'NetCashProvidedByUsedInOperatingActivities', CAPEX = 'PaymentsToAcquirePropertyPlantAndEquipment', HELD = 'AssetsOfDisposalGroupIncludingDiscontinuedOperation';
const line = ([old, now, year, cur]) => [['2025-01-01', '2025-09-30', old, '2025-11-01', '10-Q'], ['2025-01-01', '2025-09-30', now, '2026-11-01', '10-Q'], ['2025-01-01', '2025-12-31', year, '2026-02-20', '10-K'], ['2026-01-01', '2026-09-30', cur, '2026-11-01', '10-Q']];
const read = (d) => { const e = T.secTtmFromFacts(d); return { tickers: ['EXAMPLE'], ...e, scope: D.scopeOf(d, e) }; };

test('gross margin of Hecla (61.8 shown, 65.3 in the filings) and Vistance (47.0, 44.7): its own proof, only this field, a repaired one stays', () => {
  const own = R.TABLE.rows.flatMap((r) => (r.margins || []).map((x) => ({ r, x }))); assert.deepEqual(own.map(({ r, x }) => [r.listings[0], x.metric, Math.round(R.filedMargin(x) * 10)]).sort(), [['HL', 'grossMargin', 653], ['VISN', 'grossMargin', 447]]);
  for (const { r, x } of own) for (const t of [...x.revenue, ...x.profit]) {
    const s = x.sources[t.source], amount = Math.abs(t.amount).toLocaleString('en-US', s.millions ? { minimumFractionDigits: 1 } : {}); assert.ok(s.report && s.page && /^https:/.test(s.url));
    assert.ok(s.quote.split(/[\s$]+/).includes(amount), `${r.firm}: ${amount} is not in the quote`);
  }
  const at = (t, gross, revenue = row(t).revenue) => { const s = packet(t, revenue, row(t).end); s.metrics.grossMargin.value = gross; return run([s]).out[t].metrics; };
  assert.deepEqual(row('HL').fields, ['grossMargin']); assert.equal(row('HL').listings.length, 5);
  for (const t of row('HL').listings) { const m = at(t, 61.843); assert.deepEqual([m.grossMargin.value, m.priceSales.value, m.enterpriseToRevenue.value], [null, 1.6, 2.1], t + ': the hand table holds the others at read time'); assert.match(m.grossMargin.financialMissing.reason, /^Bruttomarge wird nicht gezeigt, weil .*Casa Berardi/); }
  assert.equal(at('VISN', 47).grossMargin.value, null);
  for (const t of ['HL', 'VISN']) { const right = R.filedMargin(row(t).margins[0]); for (const v of [right - 1.99, right + 1.99]) assert.equal(at(t, v).grossMargin.value, v, t); for (const v of [right - 2.01, right + 2.01]) assert.equal(at(t, v).grossMargin.value, null, t); }
  assert.equal(at('HL', 61.843, 1503682000).grossMargin.value, 61.843, 'the revenue without the mine');
  const ready = prepareSnapshot(run([packet('HL', row('HL').revenue, row('HL').end)]).out.HL); assert.deepEqual([...ALL, 'grossMargin'].map((f) => (ready.metrics[f] || {}).value ?? null), [null, null, null, null], 'both tables together');
  assert.throws(() => R.validate(altered('HL', (r) => { delete r.margins; })), /no proof for grossMargin/); assert.throws(() => R.validate(altered('HL', (r) => { r.margins[0].seen = 64; })), /more than 2 points/);
});

test('the detection only reports, on a scan started by hand: equal margins on both bases, a missing tag, a second small sale, an amended year', async () => {
  const lines = { [REV]: line([750, 600, 1000, 600]), [OCF]: line([75, 60, 100, 60]), [CAPEX]: line([15, 12, 20, 12]) };
  const cases = { equal: { ...lines, [HELD]: [[null, '2025-12-31', 200, '2026-11-01', '10-Q'], [null, '2026-09-30', 0, '2026-11-01', '10-Q']] }, untagged: lines,
    second: { ...lines, [HELD]: [[null, '2025-12-31', 200, '2026-02-20', '10-K'], [null, '2025-12-31', 210, '2026-11-01', '10-Q'], [null, '2026-09-30', 0, '2026-11-01', '10-Q']] },
    amended: { ...lines, [REV]: [...lines[REV], ['2025-01-01', '2025-12-31', 1000.001, '2026-12-29', '10-K/A']] } };
  for (const [name, l] of Object.entries(cases)) {
    const e = read(doc(l)), { out, counts } = run([packet('AAPL', e.revenue, e.end)], { '0000320193': { ...e, tickers: ['AAPL'] } }, {});
    assert.equal(e.scope.gap, 150 * M, name); assert.deepEqual(shown(out.AAPL), [8, 1.6, 2.1], name); assert.deepEqual(counts.refuted, [], name);
    const sec = { '0000320193': { ok: true, form: '10-Q', tickers: ['AAPL'] }, '0000000002': { ok: true, form: '10-K', tickers: ['YEAR'] }, '0000000003': { ok: true, form: '10-Q', tickers: ['GONE'] }, '0000000004': { ok: true, form: '10-Q', tickers: ['BROKEN'] } }, asked = [];
    const seen = await scan(sec, async (cik) => { asked.push(cik); if (cik.endsWith('4')) throw new Error('HTTP 503'); return cik.endsWith('193') ? doc(l) : null; });
    assert.deepEqual([asked.length, seen.read, seen.failed], [3, 1, ['GONE', 'BROKEN']], name + ': a fiscal year needs no reading, an unread firm is named');
    assert.deepEqual(report({ sec, vendor: {}, snaps: new Map(), day: DAY, found: seen.found }).candidates.map((c) => c.ticker), ['AAPL'], name);
  }
  assert.deepEqual([read(doc(cases.untagged)).scope.heldNow, read(doc(cases.equal)).scope.heldNow], [null, 0], 'not tagged is not zero');
  assert.equal(read(doc({ ...lines, [REV]: line([605, 600, 1000, 600]) })).scope, null, 'less than 1 % is rounding');
});

test('no program that writes a figure loads the detection: every script of the workflows and every writer, with all they require', () => {
  const root = path.join(__dirname, '..'), read = (f) => fs.readFileSync(f, 'utf8'), flows = path.join(root, '.github', 'workflows');
  const inFlows = fs.readdirSync(flows).flatMap((f) => read(path.join(flows, f)).match(/(?:scripts|src)\/[\w./-]+\.js/g) || []);
  const inPackage = Object.values(JSON.parse(read(path.join(root, 'package.json'))).scripts || {}).flatMap((x) => x.match(/(?:scripts|src)\/[\w./-]+\.js/g) || []);
  const writers = fs.readdirSync(path.join(root, 'scripts')).filter((f) => /^(write|apply|pull|build|merge|refresh)-.*\.js$/.test(f)).map((f) => 'scripts/' + f);
  const start = [...new Set([...inFlows, ...inPackage, ...writers, 'scripts/fcf-ttm-overlay.js', 'src/scoring/run-screener.js'])].filter((f) => fs.existsSync(path.join(root, f)));
  const file = (from, x) => [x, x + '.js', x + '/index.js'].map((y) => path.resolve(path.dirname(from), y)).find((y) => fs.existsSync(y) && fs.statSync(y).isFile() && y.endsWith('.js'));
  const reached = new Set(), walk = (f) => { if (reached.has(f)) return; reached.add(f); for (const m of read(f).matchAll(/(?:require\(|from |import\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)) { const y = file(f, m[1]); if (y) walk(y); } };
  for (const f of start) walk(path.join(root, f));
  const names = [...reached].map((f) => path.relative(root, f).replace(/\\/g, '/'));
  assert.ok(start.length > 60 && names.length > 150, `the walk sees the programs (${start.length}, ${names.length})`);
  for (const f of ['lib/refuted-figures.js', 'lib/fcf-ttm.js', 'scripts/write-filter-universe.js', 'scripts/write-findash-export.js']) assert.ok(names.includes(f), f);
  for (const f of ['lib/scope-detect.js', 'scripts/refuted-figures-report.js']) assert.ok(!names.includes(f), f + ' is loaded by a program that writes figures');
  const store = read(path.join(root, 'scripts', 'fcf-ttm-overlay.js')); assert.doesNotMatch(store, /scope/, 'the SEC store carries no hint');
});

test('BILL: mixed today, and the fiscal year of August 2026 keeps the next three sums refuted', () => {
  const r = row('BILL'), CIK = r.cik, today = bill.sec, names = ['BILL', '0M5.DE', '1BILL.MI'], held = [...ALL, 'grossMargin', 'ebitdaMargins'];
  const now = run(names.map((t) => structuredClone(bill.snapshots[t])), { [CIK]: today }, Object.fromEntries(names.map((t) => [t, entry(today.revenue, '2026-09-30', { ocf: today.ocf, capex: today.capex })]))).out;
  for (const t of names) {
    const f = F.buildUniverse({ snapshots: [prepareSnapshot(now[t])], excluded: new Map([[t, ['test']]]), athEntries: {}, generatedAt: '2026-12-30T12:00:00Z' }).rows[0];
    assert.deepEqual([f.fcf, f.fp, f.r40, f.ps, f.evs, f.gm], Array(6).fill(undefined), t); assert.equal(prepareSnapshot(now[t]).metrics.ebitdaMargins.value, null);
    assert.deepEqual([f.g, f.g3], [12.51, 16.02]); assert.equal(f.aus.filter((x) => /Prämien für Kartenkunden/.test(x)).length, 1);
  }
  // Repaired for the same twelve months: 1,344.9 and 26.42 % come through.
  const good = (rev, end) => entry(rev, end, { ocf: 415786000, capex: 60479000 }), fixed = run(names.map((t) => packet(t, 1344880000, '2026-09-30')), { [CIK]: today }, Object.fromEntries(names.map((t) => [t, good(1344880000, '2026-09-30')]))).out;
  for (const t of names) assert.deepEqual(shown(fixed[t], held), [26.42, 1.6, 2.1, 60, 20], t);
  // February and May 2027 (amounts of the months invented): the sum still starts from 1,653.2.
  for (const [end, day, mixed] of [['2026-12-31', '2027-02-10', 1720 * M], ['2027-03-31', '2027-05-12', 1750 * M]]) {
    const year = { end: '2026-06-30', revenue: 1653160000 }, sec = { [CIK]: good(mixed, end) }, at = (rev, s = { ...sec[CIK], year }) => run(names.map((t) => packet(t, rev, end)), s ? { [CIK]: s } : {}, Object.fromEntries(names.map((t) => [t, good(rev, end)])), day).out;
    for (const [what, rev, s] of [['mixed', mixed], ['four quarters, two on the old rule', mixed - 169 * M], ['entry without its year', mixed, sec[CIK]], ['year without an amount', mixed, { ...sec[CIK], year: { end: '2026-06-30' } }], ['new filing not read yet', mixed - 347604000, today], ['no entry', mixed - 347604000, null]]) {
      const out = at(rev, s); for (const t of names) assert.deepEqual(shown(out[t], held), Array(5).fill(null), `${end} ${what} ${t}`);
      const period = s === today ? 'Zwölfmonatsumsatz' : `Umsatz der zwölf Monate bis ${end.split('-').reverse().join('.')}`; // the filing names another period than packet and Yahoo row
      assert.ok(reasons(out.BILL).some((x) => x.includes('P/S') && x.includes(`weil der verwendete ${period} nicht auf einheitlicher Grundlage belegt ist.`)), `${what}: ${reasons(out.BILL).join()}`);
    }
    const repaired = at(mixed - 347604000); for (const t of names) assert.deepEqual(shown(repaired[t], RATIOS), [1.6, 2.1], `${end} repaired ${t}`); assert.ok(shown(repaired.BILL)[0] > 20);
    const recast = at(mixed - 347604000, { ...good(mixed - 347604000, end), year: { end: '2026-06-30', revenue: 1305556000 } }); assert.deepEqual(shown(recast.BILL, held).slice(1), [1.6, 2.1, 60, 20], 'the year itself printed anew');
  }
  const full = run(names.map((t) => packet(t, 1480 * M, '2027-06-30')), { [CIK]: good(1480 * M, '2027-06-30') }, Object.fromEntries(names.map((t) => [t, good(1480 * M, '2027-06-30')])), '2027-08-25').out;
  for (const t of names) assert.equal(shown(full[t], held).filter((x) => x === null).length, 0, 'August 2027: the new year is on one rule ' + t);
});

test('BILL: a mixed sum stays empty whatever quarter packet and stores name; the sentence names a period only while all agree on it', () => {
  const r = row('BILL'), CIK = r.cik, names = r.listings, held = [...RATIOS, 'grossMargin', 'ebitdaMargins'], all = [1.6, 2.1, 60, 20], none = [null, null, null, null];
  const mixed = 1729844000, fixed = mixed - 347604000, dec = '2026-12-31', year = { end: '2026-06-30', revenue: 1653160000 }, sec = { ...entry(mixed, dec), year }, old = { ...entry(r.revenue, r.end), year };
  const at = (rev, end, s, v, day = '2027-02-12') => run(names.map((t) => packet(t, rev, end)), s ? { [CIK]: s } : {}, v ? Object.fromEntries(names.map((t) => [t, v])) : {}, day).out;
  for (const end of ['2026-09-30', null, dec]) {
    for (const [what, s, v] of [['both stores new', sec, entry(mixed, dec)], ['only the SEC entry new', sec, old], ['only the Yahoo row new', old, entry(mixed, dec)]]) {
      const out = at(mixed, end, s, v); for (const t of names) assert.deepEqual(shown(out[t], held), none, `${t} ${what}, quarter ${end}`);
      const why = reasons(out.BILL).filter((x) => x.includes('P/S')), agreed = end === dec && what === 'both stores new'; assert.equal(why.length, 1);
      assert.ok(why[0].includes(agreed ? 'weil der verwendete Umsatz der zwölf Monate bis 31.12.2026 nicht auf' : 'weil der verwendete Zwölfmonatsumsatz nicht auf'), `${what}, quarter ${end}: ${why[0]}`);
    }
    for (const t of names) assert.deepEqual(shown(at(fixed, end, sec, entry(mixed, dec))[t], held), all, `${t}: proved by the SEC sum less the offset, quarter ${end}`);
    for (const t of names) assert.deepEqual(shown(at(1344880000, end, sec, entry(mixed, dec))[t], held), all, `${t}: the checked right sum to September, quarter ${end}`);
  }
  // May 2027: the filing to March is read, the packet still carries list and revenue to December.
  const may = reasons(at(mixed, dec, { ...entry(1740 * M, '2027-03-31'), year }, entry(mixed, dec), '2027-05-11').BILL).filter((x) => x.includes('P/S')); assert.equal(may.length, 1); assert.ok(!/ bis 31\.(12|03)\./.test(may[0]), may[0]);
});

test('BILL at the end of the window: no quarter end lets a revenue pass, a store of the next annual report or a later one does', () => {
  const r = row('BILL'), CIK = r.cik, names = r.listings, held = [...RATIOS, 'grossMargin', 'ebitdaMargins'], all = [1.6, 2.1, 60, 20], none = [null, null, null, null];
  const mar = '2027-03-31', jun = '2027-06-30', sep = '2027-09-30', mixed = 1773600000, right = 1476 * M, march = { ...entry(mixed, mar), year: { end: '2026-06-30', revenue: 1653160000 } }, june = entry(right, jun);
  const at = (rev, end, s, v, day = '2027-08-23') => run(names.map((t) => packet(t, rev, end)), s ? { [CIK]: s } : {}, v ? Object.fromEntries(names.map((t) => [t, v])) : {}, day).out;
  const is = (want, out, what) => { for (const t of names) assert.deepEqual(shown(out[t], held), want, `${t}: ${what}`); };
  for (const [stores, s, v] of [['both at June', june, june], ['both at March', march, entry(mixed, mar)], ['SEC at June', june, entry(mixed, mar)], ['Yahoo at June', march, june], ['none', null, null], ['Yahoo says June over the sum to March', march, entry(mixed, jun)]]) for (const end of [jun, sep, mar, null]) {
    const out = at(mixed, end, s, v); is(none, out, `mixed sum, quarter ${end}, stores ${stores}`);
    const named = end === mar && stores === 'both at March', why = reasons(out.BILL).filter((x) => x.includes('P/S')); assert.equal(why.length, 1); assert.equal(/ bis \d\d\./.test(why[0].split(' BILL zieht')[0]), named, why[0]);
  }
  for (const end of [jun, mar, null]) for (const [s, v] of [[june, june], [june, entry(mixed, mar)], [march, june], [null, june], [june, null]]) is(all, at(right, end, s, v), `right sum to June, quarter ${end}, one store proves it`);
  is(none, at(1653160000, '2026-06-30', march, null, '2027-05-14'), 'the refuted fiscal year itself, once a later report is known');
  is(none, at(right, jun, march, entry(mixed, mar)), 'no store of that period yet'); is(none, at(1500 * M, sep, june, null, '2027-11-12'), 'the next quarter, no store of it yet');
  is(all, at(1500 * M, sep, june, entry(1500 * M, sep), '2027-11-12'), 'the Yahoo row of the next quarter'); is(all, at(1500 * M, sep, { ...entry(1500 * M, sep), year: june }, june, '2027-11-12'), 'the filing of the next quarter');
  is(none, at(1382240000, '2026-12-31', null, entry(1382240000, '2026-12-31'), '2027-02-12'), 'inside the window a Yahoo row alone proves nothing');
});

test('BILL: a fiscal year printed anew proves its own sum only, for the ratios and for the margin of the Yahoo row', () => {
  const CIK = row('BILL').cik, dec = '2026-12-31', cash = { ocf: 350 * M, capex: 50 * M }, right = 1385.8 * M, sec = { ...entry(right, dec, cash), year: { end: '2026-06-30', revenue: 1305556000 } };
  const at = (t, rev) => run([packet(t, rev, dec)], { [CIK]: sec }, { [t]: entry(rev, dec, cash) }, '2027-02-12').out[t];
  for (const t of ['BILL', '0M5.DE']) assert.deepEqual(shown(at(t, right)), [21.65, 1.6, 2.1], t);
  assert.deepEqual(shown(at('BILL', 1733.4 * M)), [21.65, null, null], 'the margin of the filing, not 17.31 of the mixed Yahoo row'); assert.deepEqual(shown(at('0M5.DE', 1733.4 * M)), [null, null, null]);
  assert.ok(reasons(at('BILL', 1733.4 * M)).some((x) => /^P\/S.* bis 31\.12\.2026 nicht auf einheitlicher Grundlage/.test(x)));
});

test('BILL: the revenue of the packet moves on before its quarter list and both stores do; the sentence names no period', () => {
  const r = row('BILL'), year = { end: '2026-06-30', revenue: 1653160000 }, now = { ...entry(r.revenue, r.end), year }, held = [...RATIOS, 'grossMargin', 'ebitdaMargins'], none = [null, null, null, null], all = [1.6, 2.1, 60, 20];
  const at = (rev, end, s = now, v = now) => run(r.listings.map((t) => packet(t, rev, end)), s ? { [r.cik]: s } : {}, v ? Object.fromEntries(r.listings.map((t) => [t, v])) : {}, '2027-02-05').out;
  for (const [s, v] of [[now, now], [null, null], [now, null]]) for (const end of ['2026-09-30', null, '2026-06-30']) for (const t of r.listings) {
    const x = at(1729844000, end, s, v)[t]; assert.deepEqual(shown(x, held), none, `${t} ${end}`);
    const why = reasons(x).filter((q) => q.includes('P/S')); assert.equal(why.length, 1); assert.ok(why[0].includes('weil der verwendete Zwölfmonatsumsatz nicht auf einheitlicher Grundlage belegt ist. BILL zieht'), why[0]);
    assert.deepEqual(shown(at(1344880000, end, s, v)[t], held), all, 'the checked right sum');
  }
  assert.deepEqual(shown(at(1653160000, '2026-06-30').BILL, held), all, 'the fiscal year itself is no mixed sum'); assert.deepEqual(shown(at(1653160000, '2026-09-30').BILL, held), none);
});

test('applying twice equals applying once, and a repaired packet gets its own values back', () => {
  const r = row('APTV'), sec = { [r.cik]: entry(r.revenue, r.end, { tickers: ['APTV'] }) }, first = run([packet('APTV', r.revenue, r.end)], sec).out.APTV, again = run([first], sec);
  assert.deepEqual(again.out.APTV, first); assert.equal(again.counts.changed, 0);
  const lifted = structuredClone(first); lifted.metrics.revenueTTM.value = 9505 * M; assert.deepEqual(shown(run([lifted], sec).out.APTV), [null, 1.6, 2.1]);
});

test('the SEC entry says which fiscal year its sum starts from; a full year has none', () => {
  const lines = { [REV]: line([750, 600, 1000, 620]), [OCF]: line([75, 60, 100, 60]), [CAPEX]: line([15, 12, 20, 12]) }, e = T.secTtmFromFacts(doc(lines));
  assert.deepEqual(e.year, { end: '2025-12-31', revenue: 1000 * M}); assert.equal(e.revenue, 1020 * M);
  const y = T.secTtmFromFacts(doc(Object.fromEntries(Object.entries(lines).map(([k, a]) => [k, [a[2]]])))); assert.ok(y.ok && !('year' in y));
});

test('the report: unchecked firms, rows that end, old sums that remain; a judged firm comes back with its next period', () => {
  const zd = row('ZD'), scope = { yearEnd: '2025-12-31', year: 1, yearRest: 1, gap: 5 * M, share: 0.1, heldAtYearEnd: null, heldNow: null }, at = (sec, day, vendor = {}, snaps = new Map()) => report({ sec, vendor, snaps, day, found: sec });
  const state = (o) => o.rows.find((r) => r.firm === 'Ziff Davis').state, etsy = R.TABLE.looked.find((l) => l.ticker === 'ETSY');
  const cur = { [zd.cik]: { ...entry(zd.revenue, zd.end), scope }, [etsy.cik]: { ...entry(3010 * M, etsy.end), tickers: ['ETSY'], scope }, '0000000001': { ...entry(10 * M, '2026-09-30'), tickers: ['NEW'], scope } };
  assert.deepEqual(at(cur, '2026-10-20').candidates.map((c) => c.ticker), ['NEW']); assert.equal(state(at(cur, '2026-10-20')), 'active');
  assert.equal(state(at(cur, '2026-12-30')), 'ends with the next report'); assert.equal(state(at(cur, '2027-03-01')), 'no newer report, look why');
  const next = { ...cur, [zd.cik]: { ...entry(1300 * M, '2026-12-31'), scope: null }, [etsy.cik]: { ...cur[etsy.cik], end: '2026-12-31' } };
  assert.equal(state(at(next, '2027-03-01')), 'ended'); assert.match(state(at(next, '2027-03-01', { ZD: entry(zd.revenue, '2026-09-30') })), /old sum still in ZD \(Yahoo row\)/);
  assert.ok(at(next, '2027-03-01').candidates.some((c) => c.ticker === 'ETSY'));
  const b = (end) => report({ sec: { [row('BILL').cik]: { ...entry(1, end), scope: null } }, vendor: {}, snaps: new Map(), day: '2027-02-15' }).rows.find((r) => r.firm === 'BILL Holdings').state;
  assert.deepEqual([b('2026-12-31'), b('2027-06-30')], ['active', 'ended'], 'BILL waits for its next annual report');
  assert.match(report({ sec: {}, vendor: {}, snaps: new Map([['ZD', packet('ZD', 1, null)]]), day: DAY }).rows.find((r) => r.firm === 'Ziff Davis').notes.join(), /without quarter end, only the refuted amount itself is recognised/);
});

test('the report names a listing whose packet still carries the old sum, whatever the stores say', () => {
  const zd = row('ZD'), old = entry(zd.revenue, zd.end), right = entry(1360849000, '2026-12-31'), at = (sec, v, end) => report({ sec: { [zd.cik]: sec }, vendor: { ZD: v }, snaps: new Map([['ZD', packet('ZD', zd.revenue, end)]]), day: '2027-02-15' }).rows.find((r) => r.firm === 'Ziff Davis');
  for (const [sec, v, state] of [[old, old, 'no newer report, look why'], [right, old, 'new report, old sum still in ZD (Yahoo row), ZD (packet)'], [right, right, 'new report, old sum still in ZD (packet)']]) {
    const x = at(sec, v, '2026-12-31'); assert.equal(x.state, state); assert.match(x.notes.join(), /old sum beside another quarter, its ratios stay empty: ZD \(newest quarter 2026-12-31\)/);
  }
  assert.match(at(right, right, null).notes.join(), /ZD \(newest quarter not named\)/); assert.deepEqual(at(old, old, zd.end).notes, []);
});
