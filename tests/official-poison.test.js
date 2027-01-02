'use strict';
// Run standalone: node tests/official-poison.test.js (exit 0 green, 1 red).
// Poison test of W17 plan 4.8, number 2: every value the vendor delivered is falsified except prices and estimates; records and
// boards have to be the same bytes. The allow list stands in scripts/official-poison-run.js; the field list of the loader is not read.
// Fixture: 32 real US listings of 2026-12-19, 25 of them admitted. It starts from the list of listings, not from the snapshots.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const zlib = require('node:zlib');
const ROOT = path.join(__dirname, '..');
const { officialSnapshot } = require('../lib/official-snapshot.js');
const { sizeEvidence } = require('../lib/official-size.js');
const { assemble, score } = require('../scripts/official-snapshot-shadow.js');
const { NAMES, poison, filesOf } = require('../scripts/official-poison-run.js');

const F = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures/official-poison/firms.json.gz'))));
// The stored statements are older than the mark of the year before. Without it the margin trajectory is empty everywhere, and a vendor value in the older
// quarters would be cut away unseen; so the mark is set here. It says nothing about the real basis of these firms.
for (const s of F.statements) for (const q of s.quarters || []) for (const line of ['revenue', 'operatingIncome']) if (q[line]) q[line].yearAgo = 'unchanged';
// They are older than the year pairs of the cycle deduction, too, and without any pair no firm gets a rank (tests/scoring/compared-years.test.js). Even years for all, for the same reason.
for (const s of F.statements) {
  const ends = (s.years || []).map((y) => y.end), even = (start) => ({ newer: 1, older: 1, start, unit: s.currency, concept: 'x' });
  if (ends.length && !s.yearPairs) s.yearPairs = { ends, pairs: ends.slice(1).map((older, i) => ({ newer: ends[i], older, accn: '0000000000-26-000001', form: '10-K', filed: '2026-03-01', source: 'page', revenue: even(older), operatingIncome: even(older) })) };
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'official-poison-'));
const put = (name, value) => { const f = path.join(TMP, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, value); };
put('size/listings.json', JSON.stringify(F.size)); put('dates/listings.json', JSON.stringify(F.dates)); put('admission/listings.json', JSON.stringify(F.admission)); put('admission/report.json', JSON.stringify({ asOf: F.asOf }));
put('ciks.json', JSON.stringify(F.ciks)); put('statements/statements.ndjson.gz', zlib.gzipSync(F.statements.map((s) => JSON.stringify(s)).join('\n')));
const INPUT = { statements: path.join(TMP, 'statements'), dates: path.join(TMP, 'dates'), size: path.join(TMP, 'size'), admission: path.join(TMP, 'admission'), ciks: path.join(TMP, 'ciks.json'), asOf: F.asOf };
const tickers = F.size.map((r) => r.ticker), donorOf = (t) => F.raw[tickers[(tickers.indexOf(t) + 1) % tickers.length]] || null;

let runs = 0, failed = 0;
/** One complete run: records and every board file as bytes. */
async function run(rawOf, more = {}) {
  const { records } = await assemble({ ...INPUT, rawOf, ...more }), out = path.join(TMP, 'out' + runs++);
  fs.mkdirSync(out);
  const { rows } = score(records.filter((r) => r.admitted), { asOf: F.asOf, out, frozen: null });
  return { records, rows, snapshots: JSON.stringify(records.map((r) => [r.ticker, r.admitted, r.board, r.snapshot])), files: JSON.stringify(filesOf(out)), scores: JSON.stringify(rows) };
}
const check = async (name, fn) => { try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).slice(0, 600)); } };
const stored = (t) => F.raw[t] || null;
const falsified = (name, reached) => (t) => (F.raw[t] ? poison(F.raw[t], t, name, donorOf(t), reached) : null);

/** The loader with one block of the vendor let through again wherever the official side is empty. */
const leak = (block) => (raw, official) => {
  const result = officialSnapshot(raw, official);
  const fill = (to, from) => { if (to === null || to === undefined) return structuredClone(from ?? null); if (typeof to === 'object' && from && typeof from === 'object') for (const k of Object.keys(from)) to[k] = fill(to[k], from[k]); return to; };
  if (raw[block] !== undefined) result.snapshot[block] = fill(result.snapshot[block], raw[block]);
  return result;
};
/** The loader itself with the emptying switched off: company fields are carried over like prices. */
function withoutEmptying() {
  const file = path.join(ROOT, 'lib', 'official-snapshot.js');
  let source = fs.readFileSync(file, 'utf8');
  for (const line of ["    if (entry.class === 'company') { left.push([path, entry]); return DROP; }\n", '  for (const path of companyScalars()) setAt(snapshot, path, null);\n']) {
    assert.equal(source.split(line).length, 2, 'the emptying was not found in the loader'); source = source.replace(line, '');
  }
  const m = new Module(file, module); m.filename = file; m.paths = module.paths; m._compile(source, file);
  return m.exports.officialSnapshot;
}

(async () => {
  const clean = await run(stored), of = (t) => clean.records.find((r) => r.ticker === t), row = (t) => clean.rows.find((r) => r.ticker === t);
  await check('the control set: filled values, expected gaps and certain listings', () => {
    assert.equal(clean.records.length, 32); assert.equal(clean.records.filter((r) => r.admitted).length, 25);
    assert.equal(of('AAPL').snapshot.annual.annualRev[0].value, 478834000000);
    assert.equal(of('AAPL').snapshot.marketCap.value, 4908389792320);
    assert.equal(of('CP').snapshot.meta.reportingCurrencyOriginal, 'CAD');
    assert.equal(of('ORCL').snapshot.annual.annualFCF[0], null); assert.match(of('ORCL').empty['annual.annualFCF[0]'], /^statements:capex:/);
    assert.equal(of('GOOGL').snapshot.marketCap.value, null); assert.ok(of('GOOGL').snapshot.marketCapLowerBound.value > 1e12); assert.equal(row('GOOGL').reason, 'track-undecided');
    assert.equal(of('AMD').snapshot.marketCap.value, null); assert.ok(Number.isFinite(row('AMD').score) && Number.isFinite(row('V').score)); // scored with a lower bound of the size
    assert.deepEqual([of('INTC').admitted, of('ATVK').admitted, of('ATVK').cik], [false, false, null]);
    assert.ok(clean.rows.filter((r) => Number.isFinite(r.score)).length >= 15);
    assert.equal(row('AAPL').formulaId, 'tech-hardware');
    assert.ok(of('AAPL').snapshot.timeseries.opIncQ[4]?.value > 0, 'the control set has a margin trajectory');
  });
  await check('unit and sign against the printed statements of six firms', () => {
    // Read by hand from the filed pages (R files), in the unit of the page: revenue, operating income, net income, operating cash flow, investments.
    const M = 1e6, T = 1e3, PRINTED = {
      AAPL: ['0000320193-26-000026', M, 478834, 158063, 132175, 145097, -9041], // 52/53-week year
      COST: ['0000909832-26-000093', M, 303154, 11685, 9226, 15817, -6435], // 52/53-week year
      CP: ['0000016875-26-000008', M, 15078, 5609, 4141, 5309, -3140], // Canadian dollar; net income of the shareholders; two investment rows, 3102 and 38
      GS: ['0000886982-26-000091', M, 58283, null, 17176, -45154, -2064], // like a bank: no operating income, cash used
      CRSP: ['0001193125-26-048957', T, 3510, -664571, -581599, -345014, -914], // losses
      O: ['0000726728-26-000011', T, 5749377, null, 1058590, 3994754, null], // REIT: the investments are undecided
    };
    for (const [t, [accn, unit, ...want]] of Object.entries(PRINTED)) {
      const { annual: a, meta } = of(t).snapshot, rate = t === 'CP' ? meta.fxRateApplied : 1;
      if (t === 'CP') assert.ok(rate > 0.6 && rate < 0.8, String(rate)); else assert.equal(meta.reportingCurrencyOriginal, 'USD');
      ['annualRev', 'annualOpInc', 'annualNetIncome', 'annualOCF', 'annualCapex'].forEach((f, i) => {
        const cell = a[f][0], got = (typeof cell === 'object' ? cell?.value : cell) ?? null; // investments are stored as bare numbers
        if (want[i] === null) assert.equal(got, null, `${t} ${f} ${accn}`); else assert.ok(Math.abs(got / (want[i] * unit * rate) - 1) < 1e-9, `${t} ${f} ${accn}: ${got}`);
      });
    }
  });
  await check('the same run twice gives the same bytes', async () => {
    const again = await run(stored);
    assert.ok(again.snapshots === clean.snapshots && again.files === clean.files && again.scores === clean.scores);
  });
  for (const name of NAMES) await check('poison: ' + name, async () => {
    const reached = {}, bad = await run(falsified(name, reached));
    assert.ok(Object.values(reached).reduce((a, b) => a + b, 0) >= tickers.length - 1, 'hardly anything was falsified: ' + JSON.stringify(reached));
    if (!/^(?:verdicts|shares|dates|texts)/.test(name)) for (const block of ['annual', 'timeseries', 'metrics', 'marketCap', 'meta', 'external']) assert.ok(reached[block] > 0, block + ' was not reached');
    assert.ok(bad.snapshots === clean.snapshots, 'records differ: ' + bad.records.filter((r, i) => JSON.stringify(r.snapshot) !== JSON.stringify(clean.records[i].snapshot)).map((r) => r.ticker));
    assert.ok(bad.scores === clean.scores, 'scores differ'); assert.ok(bad.files === clean.files, 'board files differ');
  });
  await check('a listing the vendor dropped keeps its score', async () => {
    const gone = await run(() => null);
    assert.equal(gone.records.length, 32); assert.ok(gone.scores === clean.scores);
  });

  // Counter-check: every way back to the vendor opened once, the test has to see it.
  await check('counter-check: meta let through stops the run, because its evidence marks are not official', async () => {
    await assert.rejects(run(stored, { load: leak('meta') }), /a figure of another source under the official stamp/);
  });
  for (const block of ['annual', 'timeseries']) await check('counter-check: ' + block + ' let through stops the run, because its figures carry no mark', async () => {
    await assert.rejects(run(stored, { load: leak(block) }), /a figure without a mark of its source under the official stamp/);
  });
  for (const block of ['metrics', 'marketCap', 'external', 'identifier', 'insiderActivity', '_quality', 'secAnnual', 'marketCapLowerBound']) await check('counter-check: ' + block + ' let through is seen', async () => {
    const load = leak(block), a = await run(stored, { load }), b = await run(falsified('mixed'), { load });
    assert.ok(a.snapshots !== b.snapshots);
    if (['metrics', 'secAnnual'].includes(block)) assert.ok(a.scores !== b.scores, 'the scores did not move');
    // The size enters no score as an amount, but it stands in every board row.
    if (block === 'marketCap') assert.ok(a.files !== b.files, 'the board files did not move');
  });
  await check('counter-check: the emptying switched off in the loader is seen in records and scores', async () => {
    const load = withoutEmptying(), a = await run(stored, { load }), b = await run(falsified('mixed'), { load });
    assert.ok(a.snapshots !== b.snapshots && a.scores !== b.scores && a.files !== b.files);
    assert.ok(a.snapshots !== clean.snapshots, 'the open loader gives the same as the closed one');
  });
  await check('counter case: a changed price changes the market value we calculate, and the record with it', async () => {
    const aapl = F.size.find((r) => r.ticker === 'AAPL'), m = aapl.evidence.marketCap, price = 300, count = 14532182000;
    const record = (p) => ({ ticker: 'AAPL', cik: aapl.cik, value: p * count, currency: 'USD', accn: m.accn, form: '10-K', filed: '2026-11-03', asOf: m.countDay, priceDay: m.priceDay, classes: [{ class: '', count, price: p, symbols: ['AAPL'], asOf: m.countDay, priceDay: m.priceDay }] });
    const value = (p) => sizeEvidence(record(p), { asOf: F.asOf });
    assert.equal(value(price).marketCap.value, price * count); assert.equal(value(price * 1.1).marketCap.value, price * 1.1 * count);
    const built = (p) => officialSnapshot(F.raw.AAPL, { size: value(p), listing: { ticker: 'AAPL', cik: aapl.cik, source: 'SEC company_tickers.json', asOf: F.asOf } }).snapshot.marketCap.value;
    assert.deepEqual([built(price), built(price * 1.1)], [price * count, price * 1.1 * count]);
  });
  await check('the poison run does not read the field list', () => {
    assert.ok(!/snapshot-field-classes|fieldClass/.test(fs.readFileSync(path.join(ROOT, 'scripts/official-poison-run.js'), 'utf8')));
  });
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' FAILED' : 'all green, ' + runs + ' runs');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
