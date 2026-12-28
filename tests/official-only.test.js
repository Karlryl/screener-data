'use strict';
// Run standalone: node tests/official-only.test.js (exit 0 green, 1 red).
// The switch "official company figures only" (lib/official-only.js), the corpus it reads (scripts/official-corpus.js) and the barrier
// in front of the publication (scripts/official-export-check.js), on 32 real US listings of 2026-12-19 (25 admitted).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const ROOT = path.join(__dirname, '..');
const { assemble } = require('../scripts/official-snapshot-shadow.js');
const { writeCorpus } = require('../scripts/official-corpus.js');
const { SIDE, checkExport, sideErrors } = require('../scripts/official-export-check.js');
const poisonExport = require('../scripts/official-poison-export.js');
const { openStore } = require('./official-store-step.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');

const F = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures/official-poison/firms.json.gz'))));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'official-only-'));
const put = (name, value) => { const f = path.join(TMP, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)); return f; };
put('size/listings.json', F.size); put('dates/listings.json', F.dates); put('admission/listings.json', F.admission); put('admission/report.json', { asOf: F.asOf });
put('ciks.json', F.ciks); put('statements/statements.ndjson.gz', zlib.gzipSync(F.statements.map((s) => JSON.stringify(s)).join('\n')));
for (const [t, s] of Object.entries(F.raw)) put('raw/' + safeSnapshotFilename(t), s);
const EPS = put('eps.json', { asOf: F.asOf, firms: { AAPL: { value: 8.98, shares: 14720306000, end: '2026-09-26', price: F.raw.AAPL.price.regularMarketPrice / 1.1, averageShares: 14720306000, coverClasses: { classes: [{ title: 'Common Stock, $0.00001 par value per share', symbols: ['AAPL'] }] }, commonHolders: { profit: { value: 132175000000, end: '2026-09-26' }, equity: { value: 112093000000, end: '2026-09-26' } } } } });
const CASH = put('cash.json', { asOf: F.asOf, rows: [{ ticker: 'AAPL', cik: F.size.find((r) => r.ticker === 'AAPL').cik, shares: { count: 14532182000, countDay: '2026-10-23', classes: [{ title: 'Common Stock, $0.00001 par value per share', member: null, count: 14532182000, symbols: ['AAPL'] }], everyClassPriced: true }, dividends: { regularTtm: { value: 1.06, unit: 'USD/shares', end: '2026-09-26' } } }] });
const storeOf = (more = {}) => ({ schema: 'official-store/v1', asOf: F.asOf, notInFacts: {}, notListed: {}, daysWithoutIndex: [], ...more }), STORE = put('store.json', storeOf());
const INPUT = { asOf: F.asOf, statements: path.join(TMP, 'statements'), dates: path.join(TMP, 'dates'), size: path.join(TMP, 'size'), admission: path.join(TMP, 'admission'), ciks: path.join(TMP, 'ciks.json'), rawOf: (t) => F.raw[t] || null };

let failed = 0, folders = 0;
const check = async (name, fn) => { try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).slice(0, 700)); } };
/** Runs code in a process of its own, because the hand tables are read once, when their module is loaded. */
const child = (on, code) => {
  const env = { ...process.env }; delete env.W17_OFFICIAL_ONLY; if (on) Object.assign(env, { W17_OFFICIAL_ONLY: '1', W17_OFFICIAL_AS_OF: F.asOf });
  const r = spawnSync(process.execPath, ['-e', code], { cwd: ROOT, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr.slice(0, 600));
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
};

(async () => {
  const { records } = await assemble(INPUT);
  const pack = (list) => put(`records-${folders++}.ndjson.gz`, zlib.gzipSync(list.map((r) => JSON.stringify(r)).join('\n')));
  const corpus = async (list, more = {}) => { const out = path.join(TMP, 'corpus-' + folders++); return { out, manifest: await writeCorpus({ records: pack(list), raw: path.join(TMP, 'raw'), out, store: STORE, eps: EPS, cash: CASH, day: F.asOf, asOf: F.asOf, min: 20, ...more }) }; };
  const good = await corpus(records), read = (t) => JSON.parse(fs.readFileSync(path.join(good.out, safeSnapshotFilename(t)), 'utf8'));

  await check('corpus: the admitted firms and nobody else, with a name and one known label of the margin source', () => {
    const files = fs.readdirSync(good.out).filter((f) => f !== '_manifest.json').sort();
    assert.deepEqual(files, records.filter((r) => r.admitted).map((r) => safeSnapshotFilename(r.ticker)).sort());
    assert.equal(good.manifest.n_eingang_snapshots, 25);
    assert.deepEqual(good.manifest.withoutIdentity, []);
    assert.equal(read('AAPL').meta.name, F.raw.AAPL.meta.name);
    assert.ok(Math.abs(read('AAPL').metrics.pe.value - F.raw.AAPL.price.regularMarketPrice / 8.98) < 1e-9);
    // The market value is that of the listed common stock; the full value of the equity, and with it P/S, is empty until every claim is proven (28.12.2026).
    const { marketCap: cap, equityValue: whole, metrics: { priceSales: ps } } = read('AAPL'); assert.ok(cap.value > 1e12); assert.equal(cap.label, 'Börsenwert der notierten Stammaktien');
    assert.deepEqual(whole, { value: null, currency: 'USD', label: 'Vollständiger Eigenkapital-Vergleichswert', reason: 'claims-not-proven' }); assert.deepEqual([ps.value, ps.financialMissing.caseId], [null, 'official:claims-not-proven']);
    assert.ok(Math.abs(read('AAPL').metrics.dividendYield.value - 106 / F.raw.AAPL.price.regularMarketPrice) < 1e-9); assert.equal(read('AAPL').metrics.enterpriseToRevenue.value, null);
    const margins = files.map((f) => JSON.parse(fs.readFileSync(path.join(good.out, f), 'utf8')).metrics.fcfMarginTTM).filter((m) => Number.isFinite(m?.value));
    assert.ok(margins.length > 5); assert.ok(margins.every((m) => m.source === 'sec-ttm'));
  });

  await check('rounding: what the rule empties is empty for every listing of the firm, whichever one the list names', async () => {
    // ResMed on 2026-12-19: the list names RSMDF, and RMD still showed the operating margin that the rule had emptied.
    const both = (rows) => rows.filter((r) => r.ticker === 'AAPL').flatMap((r) => ['AAPL', 'AAPL-B'].map((ticker) => ({ ...r, ticker }))), cik = F.size.find((r) => r.ticker === 'AAPL').cik;
    for (const part of ['size', 'dates', 'admission']) put(`two-listings/${part}/listings.json`, both(F[part]));
    put('two-listings/admission/report.json', { asOf: F.asOf });
    const flow = F.statements.find((s) => s.cik === cik).derived.ttm.operatingCashFlow, dir = (n) => path.join(TMP, 'two-listings', n);
    const run = async (named) => {
      put('two-listings/rounding/changes.csv', `ticker,line,kind,end,change,amount,why\n${named},operatingCashFlow,twelve-months,${flow.end},emptied,${flow.value},too-rough\n`);
      const made = await assemble({ ...INPUT, size: dir('size'), dates: dir('dates'), admission: dir('admission'), rounding: dir('rounding'), rawOf: () => F.raw.AAPL,
        ciks: put('two-listings/ciks.json', { ...F.ciks, ciks: { ...F.ciks.ciks, [cik]: ['AAPL', 'AAPL-B'] } }) });
      return made.records.map((r) => [r.ticker, r.snapshot.metrics.fcfMarginTTM?.value ?? null]);
    };
    assert.ok(Number.isFinite(read('AAPL').metrics.fcfMarginTTM.value));
    for (const named of ['AAPL', 'AAPL-B', cik]) assert.deepEqual(await run(named), [['AAPL', null], ['AAPL-B', null]], 'the list names ' + named);
    await assert.rejects(run('ZZZZ'), /no firm is known for ZZZZ/);
  });

  await check('corpus: old figures, figures of the future, too few firms, a lost stamp, a double firm and a used folder stop the run', async () => {
    const bent = (fn) => { const c = structuredClone(records); fn(c.filter((r) => r.admitted)); return c; };
    const fresh = (more = {}) => put(`new-${folders++}.json`, JSON.stringify({ asOf: F.asOf, day: '2026-12-24', through: '2026-12-23', withoutIndex: ['2026-12-17'], reports: { [records.find((r) => r.ticker === 'NVDA').cik]: { form: '10-Q', filed: '2026-12-22', accn: null } }, ...more }));
    const then = records.find((r) => r.ticker === 'AAPL').snapshot.marketCap.asOf.slice(0, 10), store = (close) => { const dir = path.join(TMP, 'prices-' + folders++); fs.mkdirSync(path.join(dir, 'history'), { recursive: true }); fs.writeFileSync(path.join(dir, 'history', 'history-0.json'), JSON.stringify({ AAPL: [{ date: then, close }] })); return dir; };
    const old = JSON.parse(fs.readFileSync(EPS, 'utf8')).firms.AAPL.price, day = '2026-12-24';
    await assert.rejects(corpus(records, { day }), /needs the price store of today and the list of new reports/);
    await assert.rejects(corpus(records, { day, prices: store(old), newReports: fresh({ asOf: '2026-12-01' }) }), /the list of new reports is of 2026-12-01/);
    const split = await corpus(records, { day, prices: store(old * 0.8), newReports: fresh() });
    assert.equal(JSON.parse(fs.readFileSync(path.join(split.out, 'AAPL.json'), 'utf8')).marketCap.value, null, 'a split of 5 for 4 since the store day'); assert.ok(split.manifest.marketValueWithheld.includes('AAPL'));
    assert.deepEqual(split.manifest.daysWithoutIndex, ['2026-12-17']); assert.deepEqual(split.manifest.notRead, ['NVDA']); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(split.out, 'NVDA.json'), 'utf8')).meta.reportNotRead, { form: '10-Q', filed: '2026-12-22' });
    const later = await corpus(records, { day, prices: store(old), newReports: fresh() }), value = (dir, t) => JSON.parse(fs.readFileSync(path.join(dir, t + '.json'), 'utf8')).marketCap.value;
    assert.ok(Math.abs(value(later.out, 'AAPL') / value(good.out, 'AAPL') - 1.1) < 1e-9, 'the market value follows the price of the run day');
    assert.equal(value(later.out, 'AMD'), null, 'without the price of the store there is no market value of the run day');
    // Claims beside the listed shares: their value follows the price of its own day, and nothing stands in for the market value.
    const units = await corpus(bent((c) => { const s = c.find((r) => r.ticker === 'AAPL').snapshot; s.listedSharesValue = { value: 1e12, currency: 'USD', label: 'Wert der notierten Aktien', shares: 14720306000, priceDay: then, countDay: then }; s.marketCap = { ...s.marketCap, value: null, asOf: '2026-12-10T21:00:00.000Z' }; }), { day, prices: store(old), newReports: fresh() });
    const part = JSON.parse(fs.readFileSync(path.join(units.out, 'AAPL.json'), 'utf8'));
    assert.ok(Math.abs(part.listedSharesValue.value / 1.1e12 - 1) < 1e-9); assert.equal(part.marketCap.value, null); assert.ok(part.metrics.pe.value > 0); assert.equal(part.metrics.priceSales.value, null);
    await assert.rejects(corpus(records, { day: '2026-12-25' }), /6 days before the run day/);
    await assert.rejects(corpus(records, { day: '2026-12-18' }), /after the run day/);
    await assert.rejects(corpus(records, { min: 26 }), /only 25 admitted firms/);
    await assert.rejects(corpus(bent((a) => { delete a[3].snapshot.officialRecord; })), /without the stamp/);
    await assert.rejects(corpus([...records, records.find((r) => r.admitted)]), /twice in the records/);
    await assert.rejects(corpus(records, { out: good.out }), /is not empty/);
    await assert.rejects(corpus(records, { eps: put('eps-old.json', { asOf: '2026-12-18', firms: {} }) }), /earnings per share are of 2026-12-18/);
    await assert.rejects(corpus(records, { cash: put('cash-old.json', { asOf: '2026-12-18', rows: [] }) }), /cash and balance sheets are of 2026-12-18/);
    await assert.rejects(corpus(records, { cash: put('cash-cik.json', { asOf: F.asOf, rows: [{ ticker: 'AAPL', cik: '0000000001' }] }) }), /of CIK 0000000001/);
    const half = path.join(TMP, 'corpus-half');
    await assert.rejects(corpus(records, { min: 26, out: half }));
    assert.equal(fs.existsSync(path.join(half, '_manifest.json')), false, 'a refused folder carries no manifest');
  });

  await check('corpus: a firm whose correction or whose report the store has not read gets no record; an unread original in the facts is only counted', async () => {
    const cik = (t) => records.find((r) => r.ticker === t).cik, one = (t, form, more) => ({ [cik(t)]: [...(more || []), { form, accn: '0000000001-26-000001', filed: '2026-12-01' }] });
    const left = async (more) => { const c = await corpus(records, { store: put(`store-${folders++}.json`, storeOf(more)) }); return { ...c, gone: records.filter((r) => r.admitted && !fs.existsSync(path.join(c.out, safeSnapshotFilename(r.ticker)))).map((r) => r.ticker) }; };
    for (const form of ['10-K/A', '10-Q/A', '10-KT/A', '20-F/A', '40-F/A']) {
      const c = await left({ notInFacts: one('NVDA', form, [{ form: '10-Q', accn: 'x', filed: '2026-11-01' }]) });
      assert.deepEqual([c.gone, c.manifest.reportMissing, c.manifest.n_eingang_snapshots, c.manifest.olderReportsNotInFacts], [['NVDA'], [{ ticker: 'NVDA', form, accn: '0000000001-26-000001' }], 24, 0]);
    }
    for (const form of ['10-Q', '10-K/A']) assert.deepEqual((await left({ notListed: one('AAPL', form) })).gone, ['AAPL']);
    const stays = await left({ notInFacts: one('NVDA', '10-Q'), notListed: one('AAPL', '8-K/A') }); assert.deepEqual([stays.gone, stays.manifest.reportMissing, stays.manifest.olderReportsNotInFacts], [[], [], 1]);
    const both = await left({ notInFacts: one('NVDA', '10-Q'), notListed: one('NVDA', '10-K') }); assert.deepEqual([both.gone, both.manifest.olderReportsNotInFacts], [['NVDA'], 0]);
    const twin = records.map((r) => (r.ticker === 'AMD' ? { ...r, cik: cik('NVDA') } : r)), pair = await corpus(twin, { store: put('store-twin.json', storeOf({ notInFacts: one('NVDA', '10-K/A') })), cash: put('cash-none.json', { asOf: F.asOf, rows: [] }) });
    assert.deepEqual(pair.manifest.reportMissing.map((x) => x.ticker).sort(), ['AMD', 'NVDA'], 'every listing of the firm goes');
    assert.deepEqual([good.manifest.reportMissing, good.manifest.olderReportsNotInFacts], [[], 0]);
    await assert.rejects(corpus(records, { min: 25, store: put('store-min.json', storeOf({ notInFacts: one('NVDA', '10-K/A') })) }), /only 24 admitted firms/);
    const without = storeOf(); delete without.notListed; const filing = [{ form: '10-K/A', accn: 'x' }];
    for (const [name, content, message] of [['schema', storeOf({ schema: 'official-store/v2' }), /no store this program knows/], ['day', storeOf({ asOf: '2026-12-18' }), /the store is of 2026-12-18/], ['no-list', without, /has no notListed/],
      ['list', storeOf({ notInFacts: [] }), /has no notInFacts/], ['cik', storeOf({ notInFacts: { 1045810: filing } }), /notInFacts of 1045810 cannot be read/], ['empty', storeOf({ notInFacts: { [cik('NVDA')]: [] } }), /cannot be read/], ['form', storeOf({ notInFacts: { [cik('NVDA')]: [{ accn: 'x' }] } }), /cannot be read/], ['half', '{"schema":', /JSON/]]) await assert.rejects(corpus(records, { store: put(`store-${name}.json`, content) }), message, name);
    await assert.rejects(corpus(records, { store: path.join(TMP, 'no-store.json') }), /ENOENT/);
    const line = (more) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/official-corpus.js'), '--records', pack(records), '--raw', path.join(TMP, 'raw'), '--out', path.join(TMP, 'corpus-' + folders++), '--eps', EPS, '--cash', CASH, '--day', F.asOf, '--as-of', F.asOf, '--min', '20', ...more], { encoding: 'utf8' });
    assert.equal(line([]).status, 2, 'the command needs the store'); const said = line(['--store', put('store-line.json', storeOf({ notInFacts: one('NVDA', '10-K/A') }))]); assert.equal(said.status, 0, said.stderr); assert.match(said.stdout, /^::warning::.*: NVDA 10-K\/A$/m);
    await assert.rejects(corpus(records.map((r) => (r.ticker === 'NVDA' ? { ...r, cik: '1045810' } : r))), /no CIK of ten digits/);
  });

  await check('corpus: every quarterly series has the five quarters of today, more only when asked for', async () => {
    const long = await corpus(records, { quarters: 13 }), series = (dir) => { const s = JSON.parse(fs.readFileSync(path.join(dir, 'AAPL.json'), 'utf8')).timeseries; return Object.values(s).map((x) => x.length); };
    assert.ok(series(good.out).length >= 8); assert.ok(series(good.out).every((n) => n === 5)); assert.ok(series(long.out).every((n) => n > 5));
    assert.equal(good.manifest.quarters, 5);
  });

  await check('switch on: a vendor snapshot is refused, an official one passes unrepaired; off: nothing changes', () => {
    const paths = JSON.stringify({ vendor: path.join(TMP, 'raw', 'AAPL.json'), official: path.join(good.out, 'AAPL.json') });
    const code = `const p=${paths},fs=require('fs'),{prepareSnapshot}=require('./lib/yahoo-q4-known-cases.js');const t=f=>{try{return prepareSnapshot(JSON.parse(fs.readFileSync(f)))}catch(e){return String(e.message)}};
      const o=t(p.official),v=t(p.vendor);console.log(JSON.stringify({vendor:typeof v==='string'?v:v.meta.ticker,same:o.annual.annualRev[0].value,cases:require('./lib/financial-known-cases.js').table.cases.length,
      guard:Object.keys(require('./lib/market-cap-guard.js').table).length,stores:require('./lib/fcf-stmt-shadow.js').ladeBehoerdenJahre().size,text:require('./lib/official-only.js').sourceText('laut Yahoo beim Anbieter'),marks:{...require('./lib/official-only.js').fileMark(),...require('./lib/official-only.js').rowMark()}}))`;
    const on = child(true, code), off = child(false, code);
    assert.match(on.vendor, /AAPL was not built by the official loader/);
    assert.equal(on.same, records.find((r) => r.ticker === 'AAPL').snapshot.annual.annualRev[0].value);
    assert.deepEqual([on.cases, on.guard, on.stores, on.text], [0, 0, 0, 'in den ausgelesenen Berichten']);
    assert.equal(off.vendor, 'AAPL');
    assert.ok(off.cases > 700 && off.guard > 0 && off.stores > 500);
    assert.equal(off.text, 'laut Yahoo beim Anbieter');
    assert.deepEqual([on.marks, off.marks], [{ figuresSource: 'official', figuresAsOf: F.asOf, scoreSource: 'official' }, {}]);
  });

  await check('switch on: a hold on wrong statements stays, and no reason for an old quote or a hold names the vendor', () => {
    const p = path.join(good.out, 'AAPL.json');
    const code = `const s=JSON.parse(require('fs').readFileSync(${JSON.stringify(p)})),K=require('./lib/financial-known-cases.js'),{prepareSnapshot}=require('./lib/yahoo-q4-known-cases.js'),W=require('./scripts/write-filter-universe.js');
      const row=x=>W.buildUniverse({snapshots:[x],excluded:new Map([[x.meta.ticker,['data-suspect']]]),generatedAt:'2026-12-19T10:00:00.000Z'}).rows[0];
      const loss=structuredClone(s);loss.metrics.pe={value:null,loss:true};loss.annual.annualNetIncome[0].value=5e9;const year=structuredClone(s);year.metrics.pe={value:null};year.annual.annualNetIncome[0].value=-5e9;const ctva=structuredClone(s);ctva.meta.ticker='CTVA';const old=structuredClone(s);old.marketCap.regularMarketTime='2026-12-01T21:00:00.000Z';const o=prepareSnapshot(old);
      const only=structuredClone(loss);for(const k of ['priceSales','enterpriseToRevenue','grossMargin','fcfMarginTTM'])only.metrics[k]={value:null};
      const S=require('./src/scoring/score.js'),routeEntry=x=>S.routeEntry(x,require('./src/scoring/formulas/index.js')),value=x=>require('./scripts/write-bewertung-export.js').buildFeed({snapshots:[x],generatedAt:'2026-12-19T10:00:00.000Z'}).rows.map(r=>[r.ep,r.cp,r.bp,r.nd].filter(Number.isFinite).length);
      const route=x=>{const r=routeEntry(prepareSnapshot(structuredClone(x)));return [r.action,r.reason??null]};const held=K.table.quarantines.map(q=>{const x=structuredClone(s);x.meta.ticker=q.ticker;return route(x)});
      console.log(JSON.stringify({route:route(s),heldRoutes:held,valued:value(prepareSnapshot(s)),heldValued:value(prepareSnapshot(ctva)),only:row(prepareSnapshot(only)),held:K.table.quarantines.map(q=>q.ticker).sort(),reasons:K.table.quarantines.map(q=>q.reason),free:row(prepareSnapshot(s)),loss:row(prepareSnapshot(loss)),year:row(prepareSnapshot(year)),ctva:row(prepareSnapshot(ctva)),old:row(o),reason:o.meta.marketCapReason,value:o.marketCap.value}))`;
    const env = process.env.RUN_DATE_UTC; process.env.RUN_DATE_UTC = F.asOf;
    let r, off; try { r = child(true, code); off = child(false, "console.log(JSON.stringify(require('./lib/financial-known-cases.js').table.quarantines.map(q=>[q.ticker,q.reason])))"); } finally { if (env === undefined) delete process.env.RUN_DATE_UTC; else process.env.RUN_DATE_UTC = env; }
    assert.deepEqual(r.held, ['1CTVA.MI', '2X0.DE', 'CTVA', 'CTVA.VI', 'DRVN', 'GSHD', 'HUBG', 'VYLR']);
    assert.ok(Number.isFinite(r.free.mc) && Number.isFinite(r.free.g)); assert.equal(r.free.ps, undefined); assert.ok(r.free.aus.some((a) => a.startsWith('P/S wird nicht gezeigt, weil ')), 'the filter says why'); for (const k of ['ps', 'evs', 'pe', 'g', 'g3', 'fcf', 'gm', 'r40']) assert.equal(r.ctva[k] ?? null, null, k);
    assert.deepEqual([r.loss.peSt, r.loss.zb, r.year.peSt], ['verlust', '2026-09-26', 'unbekannt'], 'the twelve months decide, not the last year');
    assert.equal(r.route[0], 'route'); assert.equal(r.heldRoutes.length, 8); assert.ok(r.heldRoutes.every(([action, reason]) => action === 'exclude' && reason === 'data-suspect'), JSON.stringify(r.heldRoutes));
    assert.ok(r.valued[0] >= 2); assert.ok(r.heldValued.every((n) => n === 0), 'no valuation figure of a held firm');
    assert.deepEqual([r.only.peSt, r.only.zb], ['verlust', '2026-09-26'], 'a loss alone names the end of its twelve months');
    assert.equal(r.value, null); assert.match(r.reason, /^Letzte Kursmeldung vom 01\.12\.2026, .* sobald eine aktuelle Kursmeldung vorliegt\./);
    assert.ok(r.old.aus.some((a) => /die Kursmeldung vom 01\.12\.2026 ist zu alt\.$/.test(a)), JSON.stringify(r.old.aus));
    for (const text of [...r.reasons, r.reason, ...r.old.aus, ...r.ctva.aus]) assert.doesNotMatch(text, /yahoo|anbieter|lieferant/i);
    assert.match(r.reasons.join(), /Die ausgelesenen Berichte zeigen die Zahlen der früheren Corteva samt Pflanzenschutz/); assert.doesNotMatch(r.reasons.join(), /negativem Umsatz/);
    assert.ok(off.length > 20 && off.some(([, reason]) => /Anbieter/.test(reason)), 'switch off: every hold with its own words');
  });

  await check('switch on: a held firm whose figures changed is reported and turns the summary into a warning, an unchanged one is only counted', () => {
    const code = (changed) => `const lines=[];console.warn=console.error=(...a)=>lines.push(a.join(' '));const s=JSON.parse(require('fs').readFileSync(${JSON.stringify(path.join(good.out, 'AAPL.json'))})),{prepareSnapshot}=require('./lib/yahoo-q4-known-cases.js');
      const q=require('./lib/financial-known-cases.js').table.quarantines.find(q=>q.ticker==='CTVA');s.meta.ticker='CTVA';
      for(const {path:[a,b,i],expected} of q.fingerprint){if(a==='annual'){s.annual[b][0]={...s.annual[b][0],value:expected};s.annual[b+'Ends'][0]=q.annualPairPeriod}else if(a==='timeseries')s.timeseries[b][i]={...s.timeseries[b][i],value:expected};else s[a][b]=expected}
      if(${changed})s.timeseries.revenueQ[0].value=905e6;prepareSnapshot(s);process.on('exit',()=>console.log(JSON.stringify(lines)))`;
    const same = child(true, code(false)), changed = child(true, code(true)), stale = (lines) => lines.filter((l) => /"reasonCode":"quarantine-fingerprint-changed"/.test(l)).length, summary = (lines) => lines.find((l) => l.includes('[financial-hand-table-summary]')) || '';
    assert.deepEqual([stale(same), stale(changed)], [0, 1]);
    assert.match(summary(same), /^\[financial.*"stale":0,"quarantined":1/); assert.match(summary(changed), /^::warning::.*"stale":1,"quarantined":1/);
  });

  // A small export of three firms, built from the records themselves.
  const firms = fs.readdirSync(good.out).filter((f) => f !== '_manifest.json').map((f) => JSON.parse(fs.readFileSync(path.join(good.out, f), 'utf8')))
    .filter((s) => Number.isFinite(s.marketCap?.value) && s.timeseries.revenueQ?.[4]?.value > 0 && !s.growthRevenue).slice(0, 3);
  const row = (s) => ({ ticker: s.meta.ticker, marketCap: s.marketCap.value, revGrowthYoYPct: (s.timeseries.revenueQ[0].value / s.timeseries.revenueQ[4].value - 1) * 100, revGrowthBasis: 'quarter',
    revGrowthSourcePeriodEnd: s.timeseries.revenueQEnds[0], revGrowthSourcePriorPeriodEnd: s.timeseries.revenueQEnds[4], price12m: { source: 'yahoo-price-store' } });
  const exported = (bend = () => {}, extra = {}) => {
    const v1 = path.join(TMP, 'v1-' + folders++), board = { figuresSource: 'official', figuresAsOf: F.asOf, profitable: firms.map(row), unprofitable: [] }, excluded = { figuresSource: 'official', figuresAsOf: F.asOf, rows: [], listingExits: [{ ticker: 'GONE' }], sizeExits: [] };
    bend(board, excluded);
    const files = { 'full/energy.json': board, 'excluded.json': excluded, ...extra };
    for (const [name, value] of Object.entries(files)) put(path.join(path.basename(v1), name), value);
    return checkExport(v1, good.out);
  };
  const barrier = {
    'a scored row without the mark of its source': [(b) => { b.profitable[0].score = 50; }, /a score without the mark/],
    'scored rows in a file without the day of its figures': [(b) => { Object.assign(b.profitable[0], { score: 50, scoreSource: 'official' }); delete b.figuresAsOf; }, /without the mark and the day/],
    'an exclusion list without the mark': [(b, x) => { delete x.figuresSource; }, /excluded\.json: company figures in a file without the mark/],
    'a number in a field nobody has classed': [(b) => { b.profitable[0].ebitdaMarginPct = 12.5; }, /ebitdaMarginPct, a number nobody has classed/],
    'a number nobody has classed inside an object of the row': [(b) => { b.profitable[0].marketCapClassesShadow = { classes: [{ shares: 5 }] }; }, /marketCapClassesShadow\.classes\.shares, a number nobody/],
    'an unclassed number under the notes of the comparison list': [(b) => { b.profitable[0].hinweise = [{ details: { acceptedValue: 7 } }]; }, /hinweise\.details\.acceptedValue, a number nobody/],
    'a gross margin the record does not carry': [(b) => { b.profitable[0].gm = 12.3; }, /gross margin 12\.3/],
    'a return on equity, which has no official figure yet': [(b) => { b.profitable[0].roe = 12; }, /roe 12, which has no official figure/],
    'an overview value no two figures give': [(b) => { Object.assign(b.profitable[0], { overviewKind: 'gp', overviewValue: 7.77 }); }, /gp 7\.77, which no two figures/],
    'a nested overview value no two figures give': [(b) => { b.profitable[0].overview = { kind: 'ffo-badge', value: 7.77 }; }, /ffo-badge 7\.77/],
    'a Rule of 40 that is not growth plus margin': [(b) => { const r = b.profitable[0]; Object.assign(r, { revGrowthPctUsed: r.revGrowthYoYPct, r40: 999 }); }, /r40 999/],
    'a used growth above the shown one': [(b) => { const r = b.profitable[0]; r.revGrowthPctUsed = 3 * Math.abs(r.revGrowthYoYPct) + 9; }, /growth used/],
    'a free cash flow margin of the year of another source': [(b) => { b.profitable[0].fcfShadow = { fcfMarginStmtFY: -88 }; }, /free cash flow margin of the year -88/],
    'an evidence record with another figure': [(b) => { Object.assign(b.profitable[0], { fieldPath: 'timeseries.revenueQ.0', normalizedValue: 5 }); }, /timeseries\.revenueQ\.0 5, in the record/],
    'a score of the filter in a file without the mark': [(b) => { b.profitable[0].sc = 50; delete b.figuresSource; }, /without the mark and the day/],
    'a firm without an official record': [(b) => { b.profitable[0].ticker = 'SAP.DE'; }, /SAP\.DE has no official record/],
    'the market value of the vendor': [(b) => { b.profitable[1].marketCap *= 1.01; }, /market value/],
    'a market value the record withholds': [(b) => { b.profitable[1].mc = b.profitable[1].marketCap; b.profitable[1].marketCap = null; b.profitable[1].mc *= 2; }, /market value/],
    'a growth that does not follow from the record': [(b) => { b.profitable[2].revGrowthYoYPct += 0.1; }, /growth/],
    'a growth against a period the record does not have': [(b) => { b.profitable[2].revGrowthSourcePriorPeriodEnd = '2020-01-01'; }, /growth/],
    'a free cash flow margin of another source': [(b) => { b.profitable[0].fcfMarginPct = 99; }, /free cash flow margin/],
    'a P/S on another market value': [(b) => { b.profitable[0].ps = 99; }, /P\/S 99/],
    'a P/S on the value of the listed stock, while the full value is not proven': [(b) => { const s = firms.find((f) => f.meta.ticker === b.profitable[1].ticker); assert.ok(s.metrics.revenueTTM.value > 0); b.profitable[1].ps = Math.round(s.marketCap.value / s.metrics.revenueTTM.value * 100) / 100; }, /P\/S [\d.]+, from the record NaN/],
    'a cash flow of the group over the value of the listed stock': [(b) => { const s = firms.find((f) => f.meta.ticker === b.profitable[1].ticker); b.profitable[1].cp = Math.round(s.annual.annualOCF[0].value / s.marketCap.value * 1e4) / 100; }, /cp -?[\d.]+, from the record NaN/],
    'an earnings yield on the net income, while the part of the common holders is not proven': [(b) => { const s = firms.find((f) => f.meta.ticker === b.profitable[1].ticker); b.profitable[1].ep = Math.round(s.annual.annualNetIncome[0].value / s.marketCap.value * 1e4) / 100; }, /ep -?[\d.]+, from the record NaN/],
    'a book value with the preferred stock in it, over the listed stock': [(b) => { const s = firms.find((f) => f.meta.ticker === b.profitable[1].ticker); b.profitable[1].bp = Math.round(s.annual.annualBalance[0].totalEquity / s.marketCap.value * 1e4) / 100; }, /bp -?[\d.]+, from the record NaN/],
    'a P/E the record does not carry': [(b) => { b.profitable[0].pe = 12.5; }, /P\/E 12.5/],
    'a dividend yield the record does not carry': [(b) => { b.profitable[0].dy = 1.2; }, /dy 1\.2, in the record/],
    'an EV/sales the record does not carry': [(b) => { b.profitable[0].evs = 3.4; }, /evs 3\.4, in the record/],
    'a payout ratio, which has no official figure yet': [(b) => { b.profitable[0].po = 40; }, /po 40, which has no official figure/],
    'a distance to the 52-week high that price and high do not give': [(b) => { b.profitable[0].d52 = -99; }, /d52 -99/],
    'a growth of the filter that no two figures give': [(b) => { b.profitable[0].g = 77.7; }, /growth 77\.7, which no two/],
    'a three-year growth of another source': [(b) => { b.profitable[0].g3 = 66.6; }, /three-year growth 66\.6/],
    'a yield on earnings the record does not give': [(b) => { b.profitable[0].ep = 55.5; }, /ep 55\.5/],
    'a debt ratio the record does not give': [(b) => { b.profitable[0].nd = 44.4; }, /nd 44\.4/],
    'quarterly earnings per share of the vendor': [(b) => { b.profitable[0].q4 = [{ q: '2026-09-30', eps: 1 }]; }, /q4, quarterly/],
    'a reason that names the vendor': [(b) => { b.profitable[0].g31Hinweis = { reason: 'Die Firma hat laut Yahoo schon Zahlen' }; }, /names the vendor/],
    'a stored market value of a firm that left': [(b, x) => { x.sizeExits.push({ ticker: '000048.SZ', marketCapUsd: 799185237 }); }, /000048\.SZ has no official record/],
  };
  await check('barrier: a clean export passes and really is compared', () => {
    const r = exported();
    assert.equal(firms.length, 3); assert.deepEqual(r.errors, []); assert.equal(r.compared, 3);
  });
  // None of the firms prints a total debt; one record of the test gets one, on disk as well.
  if (!Number.isFinite(firms[0].annual.annualBalance[0].totalDebt)) {
    firms[0].annual.annualBalance[0].totalDebt = 2 * firms[0].annual.annualBalance[0].totalCash;
    fs.writeFileSync(path.join(good.out, firms[0].meta.ticker + '.json'), JSON.stringify(firms[0]));
  }
  // No firm has a proven full value yet; one record of the test gets one that is not its listed value, and a part of the common holders that is not the whole.
  firms[0].commonHolders = { profit: { value: 0.9 * firms[0].annual.annualNetIncome[0].value }, equity: { value: 0.8 * firms[0].annual.annualBalance[0].totalEquity } };
  firms[0].equityValue = { ...firms[0].equityValue, value: 2 * firms[0].marketCap.value, reason: null }; firms[0].metrics.priceSales = { value: firms[0].equityValue.value / firms[0].metrics.revenueTTM.value };
  fs.writeFileSync(path.join(good.out, firms[0].meta.ticker + '.json'), JSON.stringify(firms[0]));
  await check('barrier: the filter growth, the three-year growth and the valuation figures of the record itself pass', () => {
    const two = (v) => Math.round(v * 100) / 100, seen = { g: 0, g3: 0, ep: 0, cp: 0, bp: 0, nd: 0 };
    const r = exported((b) => b.profitable.forEach((row, i) => {
      const s = firms[i], a = s.annual, sheet = a.annualBalance[0], cap = s.marketCap.value, v = (x) => x?.value;
      Object.assign(row, { g: two(row.revGrowthYoYPct), g3: two((Math.cbrt(v(a.annualRev[0]) / v(a.annualRev[3])) - 1) * 100), ...(s.commonHolders.profit.value && { ep: two(s.commonHolders.profit.value / cap * 100) }),
        ...(s.equityValue.value && { cp: two(v(a.annualOCF[0]) / s.equityValue.value * 100) }), ...(s.commonHolders.equity.value && { bp: two(s.commonHolders.equity.value / cap * 100) }), nd: two(((sheet.totalDebt ?? NaN) - (sheet.totalCash ?? NaN)) / v(a.annualOCF[0])) });
      for (const k of Object.keys(seen)) if (Number.isFinite(row[k])) seen[k]++;
    }));
    assert.deepEqual(r.errors, []);
    for (const [k, n] of Object.entries(seen)) assert.ok(n > 0, 'no firm of the test has ' + k);
  });
  await check('barrier: a growth against the year-ago quarter that the newest report prints itself passes, and only against that one', () => {
    const s = firms[0], file = path.join(good.out, s.meta.ticker + '.json'), was = fs.readFileSync(file, 'utf8'), q = s.timeseries, end = q.revenueQEnds[4], value = q.revenueQ[4].value * 0.9, right = (q.revenueQ[0].value / value - 1) * 100;
    const own = { value, end, currentEnd: q.revenueQEnds[0], accn: '0000000000-26-000001', basis: 'official-statement' };
    const judged = (comparison, shown = right, more = {}) => {
      const x = JSON.parse(was); x.timeseries.revenueQ[4] = null; x.timeseries.revenueQEnds[4] = null; if (comparison) x.growthComparison = comparison; Object.assign(x, more);
      fs.writeFileSync(file, JSON.stringify(x)); return exported((b) => Object.assign(b.profitable[0], { revGrowthYoYPct: shown, g: Math.round(shown * 100) / 100 })).errors.filter((e) => e.includes(s.meta.ticker + ': growth')).length;
    };
    const day = (n) => new Date(Date.parse(q.revenueQEnds[0]) - n * 86400000).toISOString().slice(0, 10);
    try {
      assert.equal(judged(own), 0); assert.equal(judged(own, right + 1), 2, 'another growth, in the board and in the filter');
      assert.equal(judged(null), 2); assert.equal(judged({ ...own, basis: 'vendor' }), 2); assert.equal(judged({ ...own, currentEnd: q.revenueQEnds[1] }), 2, 'it stands beside another quarter');
      assert.equal(judged({ ...own, end: day(180) }), 2, 'half a year is no year'); assert.equal(judged({ ...own, value: 0 }), 2);
      const series = { growthRevenue: { revenueQ: q.revenueQ.map((v, i) => (i === 4 ? null : v)), annualRev: s.annual.annualRev } };
      assert.equal(judged(own, right, series), 2, 'before price hedges its own figure counts'); assert.equal(judged({ ...own, beforeHedging: value }, right, series), 0);
    } finally { fs.writeFileSync(file, was); }
  });
  await check('barrier: the loss of a year and the newest quarter beside it have to be those of the record, after one definition of profit', () => {
    const i = firms.findIndex((x) => x.timeseries.opIncQ?.[0] && x.annual.annualOpInc?.[0]), s = firms[i], file = path.join(good.out, s.meta.ticker + '.json'), was = fs.readFileSync(file), quarter = s.timeseries.opIncQ[0].value, end = s.annual.annualOpIncEnds[0], now = s.timeseries.opIncQEnds[0];
    const at = (bend = () => {}) => exported((b) => { b.profitable[i].profitState = { definition: 'operatingIncome', year: { end, result: 'loss' }, quarter: { end: now, result: quarter > 0 ? 'profit' : 'loss' }, text: 'x' }; bend(b.profitable[i].profitState); }).errors;
    assert.match(at().join(), /profitState .*, not what the record says/, 'the year has a profit');
    try {
      const loss = structuredClone(s); loss.annual.annualOpInc[0].value = -9e6; fs.writeFileSync(file, JSON.stringify(loss)); assert.deepEqual(at(), []);
      for (const bend of [(x) => { x.quarter.result = quarter > 0 ? 'loss' : 'profit'; }, (x) => { x.quarter = null; }, (x) => { x.quarter.end = '2020-01-01'; }, (x) => { x.year.end = '2020-01-01'; }, (x) => { x.definition = 'netIncome'; }]) assert.match(at(bend).join(), /not what the record says/);
    } finally { fs.writeFileSync(file, was); }
  });
  // A reason "not proven" beside a filled value of the same figure, in any file of the export (INBX: growth 550 % beside "growth not proven").
  const held = (reason, board, reasonText = 'x') => ({ ticker: firms[0].meta.ticker, reason, board, reasonText });
  const beside = (reason, board, more) => (b, x) => { x.rows.push(held(reason, board)); delete b.profitable[0].revGrowthYoYPct; Object.assign(b.profitable[0], more); };
  const ttm = () => firms[0].metrics.fcfMarginTTM.value, hint = (label) => [`${label} wird nicht gezeigt, weil es fehlt.`];
  const { frozenReason } = require('../lib/frozen-close.js'), frozen = (fields) => frozenReason(fields, { since: '2026-01-21', days: 231 });
  Object.assign(barrier, {
    'a growth beside the reason that no growth is proven, on another page than the reason': [(b, x) => { x.rows.push(held('no-proven-growth', 'energy')); }, /revGrowthYoYPct [-\d.]+ beside the reason no-proven-growth/],
    'a three-year growth beside the reason that no growth is proven': [beside('no-proven-growth', 'energy', { g3: 5 }), /g3 5 beside the reason no-proven-growth/],
    'a growth in the list of the firms without a rank itself': [(b, x) => { b.profitable.shift(); x.rows.push({ ...held('no-proven-growth', 'energy'), beine: [{ ...held('no-proven-growth', 'energy'), revGrowthYoYPct: 5 }] }); }, /revGrowthYoYPct 5 beside the reason no-proven-growth/],
    'a growth of an older period without its end in the reason': [(b, x) => { x.rows.push(held('newest-report-without-growth', 'energy', 'Für den neuesten Bericht fehlt der Umsatz, das Wachstum ist damit nicht belegt.')); }, /revGrowthYoYPct [-\d.]+, whose period the reason does not name/],
    'a cash margin beside the reason that the sign of the cash is not proven': [(b, x) => { beside('track-undecided', 'health-care', { fcfMarginPct: ttm() })(b, x); }, /fcfMarginPct [-\d.]+ beside the reason track-undecided/],
    'a yield on earnings beside the reason that the profit of the year is not proven': [beside('track-undecided', 'energy', { ep: 5 }), /ep 5 beside the reason track-undecided/],
    'a loss of the year beside the reason that the profit of the year is not proven': [beside('track-undecided', 'energy', { profitState: { year: { result: 'loss' } } }), /profitState .* beside the reason track-undecided/],
    'a market value beside the reason that the size is not proven': [(b, x) => { x.rows.push(held('size-not-proven', undefined)); }, /marketCap [\d.]+ beside the reason size-not-proven/],
    'a figure beside the sentence that it is not shown': [(b) => { Object.assign(b.profitable[0], { pe: 12, financialDataReasons: hint('P/E') }); }, /pe 12 beside "P\/E wird nicht gezeigt/],
    'one of several figures a sentence says are not shown': [(b) => { Object.assign(b.profitable[0], { d52: -9, aus: ['Umsatzwachstum, P/S und Abstand zum 52-Wochen-Hoch werden nicht gezeigt, weil es fehlt.'] }); }, /d52 -9 beside "Umsatzwachstum, P\/S und/],
    'a market value beside the sentence that the close of the OTC listing is frozen': [(b) => { b.profitable[0].aus = [frozen(['mc', 'd52'])]; }, /marketCap [\d.]+ beside "Börsenwert und Abstand zum 52-Wochen-Hoch/],
    'a sentence about a figure nobody has classed': [(b) => { b.profitable[0].aus = hint('Zinsdeckung'); }, /"Zinsdeckung wird nicht gezeigt.*names a figure nobody has classed/],
    'a growth beside its own reason for being empty': [(b) => { b.profitable[0].revGrowthReason = 'Kein gültiges Wertepaar.'; }, /revGrowthYoYPct [-\d.]+ beside revGrowthReason/],
    'a value the row marks as missing': [(b) => { b.profitable[0].fieldStatus = { marketCap: { presence: 'missing' } }; }, /marketCap [\d.]+ marked as missing/],
    'a market value beside its lower bound': [(b) => { b.profitable[0].marketCapLowerBound = { value: 1 }; }, /marketCap [\d.]+ beside its lower bound/],
  });
  await check('barrier: a proven growth of an older period stays beside the reason that names its end, and empty figures stand beside every reason', () => {
    const s = firms[0], end = s.annual.annualRevEnds[0], pct = (s.annual.annualRev[0].value / s.annual.annualRev[1].value - 1) * 100, de = end.slice(0, 10).split('-').reverse().join('.');
    const named = (more, day = de) => exported((b, x) => { b.profitable.shift(); x.rows.push({ ...held('newest-report-without-growth', 'energy', `Das gezeigte Wachstum gilt für das Geschäftsjahr bis ${day}.`), revGrowthYoYPct: pct, ...more }); }).errors;
    assert.deepEqual(named({}), []);
    assert.match(named({ revGrowthYoYPct: pct + 1 }).join(), /whose period the reason does not name/); assert.match(named({}, '01.01.2020').join(), /whose period the reason does not name/);
    for (const [reason, board] of [['no-proven-growth', 'energy'], ['track-undecided', 'health-care'], ['track-undecided', 'energy']]) assert.deepEqual(exported((b, x) => { b.profitable.shift(); x.rows.push({ ...held(reason, board), revGrowthYoYPct: reason === 'no-proven-growth' ? null : undefined, aus: hint('P/E'), pe: null }); }).errors, []);
    assert.deepEqual(exported(beside('track-undecided', 'health-care', { pe: null })).errors, [], 'on a list that does not ask for the cash the firm keeps its other figures');
  });
  for (const [name, [bend, message]] of Object.entries(barrier)) await check('barrier refuses ' + name, () => { const r = exported(bend); assert.ok(r.errors.some((e) => message.test(e)), JSON.stringify(r.errors)); });
  await check('daily run: one figure beside a reason that calls it unproven is emptied and reported, a pattern stops the run; without the report file every single pair is refused', () => {
    const { main } = require('../scripts/official-export-check.js'), all = Array.from({ length: 23 }, (_, i) => { const s = structuredClone(firms[0]); s.meta.ticker = 'CROWD' + i; put('crowd/CROWD' + i + '.json', s); return s; });
    const head = { figuresSource: 'official', figuresAsOf: F.asOf }, quiet = (fn) => { const was = [console.log, console.error], lines = []; console.log = console.error = (x) => lines.push(x); try { return [fn(), lines.join('\n')]; } finally { [console.log, console.error] = was; } };
    const day = (files, { daily = true, corpus: from = good.out, scoring } = {}) => {
      const v1 = path.join(TMP, 'day-' + folders++), report = path.join(v1 + '-health', 'contradictions.json'); for (const [name, value] of Object.entries(files)) put(path.join(path.basename(v1), name), value);
      const read = () => Object.fromEntries(Object.keys(files).map((n) => [n, fs.readFileSync(path.join(v1, n), 'utf8')])), before = read(), [code, said] = quiet(() => main(['--corpus', from, '--v1', v1, ...(scoring ? ['--scoring', scoring] : []), ...(daily ? ['--report', report] : [])]));
      return { code, said, before, after: read(), report: fs.existsSync(report) ? JSON.parse(fs.readFileSync(report, 'utf8')) : null };
    };
    const [one, ...others] = firms, t = one.meta.ticker, two = (v) => Math.round(v * 100) / 100, zb = one.meta.mostRecentQuarter.slice(0, 10), pe = one.metrics.pe.value, years = one.annual.annualRev, g = two(row(one).revGrowthYoYPct), g3 = two((Math.cbrt(years[0].value / years[3].value) - 1) * 100), g3b = one.annual.annualRevEnds[0].slice(0, 10), no = { ...held('no-proven-growth', 'energy'), revGrowthYoYPct: 5 }, list = { 'full/energy.json': JSON.stringify({ ...head, profitable: firms.map(row) }), 'excluded.json': { ...head, rows: [held('no-proven-growth', 'energy')] } };
    const board = JSON.stringify({ ...head, profitable: firms.map(row), unprofitable: [] }, null, 2) + '\n', files = { 'full/energy.json': board, 'filter/universum.json': { ...head, rows: [{ t, g, g3, g3b, pe, zb }] }, 'excluded.json': { ...head, rows: [{ ...no, beine: [no] }] } };
    const r = day(files), at = (name) => JSON.parse(r.after[name]); assert.equal(r.code, 0, r.said);
    assert.deepEqual(at('full/energy.json').profitable, [{ ...row(one), revGrowthYoYPct: null, revGrowthBasis: 'none', revGrowthSourcePeriodEnd: null, revGrowthSourcePriorPeriodEnd: null }, ...others.map(row)].map((x) => JSON.parse(JSON.stringify(x))), 'the other rows keep their figures');
    assert.ok(r.after['full/energy.json'].startsWith('{\n  "') && r.after['full/energy.json'].endsWith('}\n'), 'the file keeps its form');
    assert.deepEqual([at('filter/universum.json').rows, at('excluded.json').rows], [[{ t, pe, zb }], [{ ...no, revGrowthYoYPct: null, beine: [{ ...no, revGrowthYoYPct: null }] }]], 'a figure of the filter goes with its period');
    assert.deepEqual([r.report.published, r.report.alerts.map((a) => [a.ticker, a.field, a.file])], [true, [[t, 'revGrowthYoYPct', 'export/excluded.json'], [t, 'revGrowthYoYPct', 'export/excluded.json'], [t, 'g', 'export/filter/universum.json'], [t, 'g3', 'export/filter/universum.json'], [t, 'revGrowthYoYPct', 'export/full/energy.json']]]);
    assert.match(r.said, new RegExp('::warning::\\[official-export\\] ' + t + ': g3 emptied in export/filter/universum\\.json'));
    const strict = day(files, { daily: false }); assert.deepEqual([strict.code, strict.after, strict.report], [1, strict.before, null], 'the tests and the gate refuse the single pair');
    const ratio = day({ 'full/energy.json': board, 'filter/universum.json': { ...head, rows: [{ t, pe, peSt: 'vorhanden', zb, aus: hint('P/E') }] } }); assert.equal(ratio.code, 0, ratio.said);
    assert.deepEqual(JSON.parse(ratio.after['filter/universum.json']).rows, [{ t, peSt: 'unbekannt', aus: hint('P/E') }], 'with the last figure of the twelve months goes their end');
    // What is added up from the figure goes with it.
    const used = Math.round(row(one).revGrowthYoYPct * 10) / 10, margin = one.metrics.fcfMarginTTM.value, sum = { ...row(one), revGrowthPctUsed: used, fcfMarginPct: margin, r40: used + margin, revGrowthReason: 'Kein gültiges Wertepaar.' };
    const added = day({ 'full/energy.json': { ...head, profitable: [sum, ...others.map(row)] } }); assert.equal(added.code, 0, added.said);
    assert.deepEqual(['revGrowthPctUsed', 'r40', 'fcfMarginPct'].map((k) => JSON.parse(added.after['full/energy.json']).profitable[0][k]), [null, null, margin]);
    // A rule that is wrong hits many firms: more than 20 of them, or every row of a file that shows the figure.
    const missing = (bad, of, field = 'marketCap') => ({ ...head, rows: all.slice(0, of).map((s, i) => ({ ticker: s.meta.ticker, marketCap: s.marketCap.value, ...(i < bad && { fieldStatus: { [field]: { presence: 'missing' } } }) })) });
    const many = (...a) => day({ 'full/energy.json': missing(0, 1), 'survival.json': missing(...a) }, { corpus: path.join(TMP, 'crowd') });
    assert.deepEqual([many(20, all.length).code, many(4, 4).code, many(5, 6).code], [0, 0, 0]);
    for (const [a, why] of [[many(21, all.length), /21 listings with a figure/], [many(5, 5), /in every row that shows it: survival\.json marketCap/]]) { assert.deepEqual([a.code, a.after, a.report.published], [1, a.before, false]); assert.match(a.said, why); }
    // The files of the scoring are published as well: the list of the export holds there too, and a fault in one folder leaves both alone.
    const top = (more) => put('top-' + folders++ + '/survival.json', { rows: [{ ...JSON.parse(JSON.stringify(row(one))), ...more }] }), under = top({}), wrong = top({ marketCap: 1 });
    const both = day(list, { scoring: path.dirname(under) }); assert.equal(both.code, 0, both.said); assert.equal(JSON.parse(fs.readFileSync(under, 'utf8')).rows[0].revGrowthYoYPct, null); assert.ok(both.report.alerts.some((a) => a.file === 'scoring/survival.json'));
    const half = day(list, { scoring: path.dirname(wrong) }); assert.deepEqual([half.code, half.after, half.report.published], [1, half.before, false]);
    assert.match(day({ 'full/energy.json': board, 'excluded.json': list['excluded.json'] }, { daily: false, scoring: path.dirname(top({})) }).said, /official-scoring\] survival\.json\.rows: \S+: revGrowthYoYPct/);
    // Another fault stops the run as before and leaves the files alone; a figure nobody has classed is reported, for there is nothing to empty.
    const other = day({ ...files, 'survival.json': { ...head, rows: [{ ticker: t, marketCap: 1 }] } }); assert.deepEqual([other.code, other.after], [1, other.before]);
    const word = day({ 'survival.json': { ...head, rows: [{ ...row(one), aus: hint('Zinsdeckung') }] } }); assert.deepEqual([word.code, word.after, word.report.alerts.map((a) => a.field)], [0, word.before, [null]]);
  });
  await check('barrier: a listing without a record may show its name and its price in the filter, nothing else and nowhere else', () => {
    const other = { t: 'SAP.DE', n: 'SAP SE', c: 'Germany', s: 'Technology', d52: -16.3, ath: -20, asOf: '2026-12-18', peSt: 'unbekannt', dySt: 'unbekannt', aus: ['x'] };
    assert.deepEqual(exported(undefined, { 'filter/universum.json': { rows: [other] } }).errors, []);
    for (const more of [{ mc: 2e11 }, { g: 9.9 }, { sc: 80 }, { fpe: 20 }]) assert.match(exported(undefined, { 'filter/universum.json': { rows: [{ ...other, ...more }] } }).errors.join(), /SAP\.DE has no official record, but shows/);
    assert.match(exported(undefined, { 'filter/bewertung.json': { rows: [other] } }).errors.join(), /SAP\.DE has no official record/);
  });
  await check('switch on: a hold on prices acts on a listing with its name only, in words of our own, and the barrier lets the row through', async () => {
    const holds = require('../configs/financial-known-cases.json').reviewHolds, held = holds.filter((h) => h.metrics.includes('fiftyTwoWeekHigh') || h.storeFields?.includes('ath'));
    const code = (day) => `process.env.RUN_DATE_UTC=${JSON.stringify(day)};const {namesOnly,NO_OFFICIAL}=require('./lib/official-only.js'),W=require('./scripts/write-filter-universe.js'),holds=require('./configs/financial-known-cases.json').reviewHolds,events=[];
      const snap=(t,cell)=>({meta:{ticker:t,name:'Firma',country:'Germany'},price:{regularMarketPrice:100,currencyUnit:'EUR'},marketCap:{value:1e9},metrics:{fiftyTwoWeekHigh:cell,pe:{value:9}}});
      const stored=h=>({value:null,financialMissing:{reasonCode:'metric-held',reason:h.reason,caseId:h.caseId,originalVendorRow:{value:200},revision:h.revision}}),all=h=>[h.ticker,...(h.listingAliases||[])];
      const feed=pulled=>{const s=[snap('FREE.X',{value:200}),snap('GONE.X',stored({reason:'Abstand zum 52-Wochen-Hoch wird nicht gezeigt, weil Yahoo falsche Kurse liefert.',caseId:'removed',revision:'x'})),...holds.flatMap(h=>all(h).map(t=>snap(t,pulled&&h.metrics.includes('fiftyTwoWeekHigh')?stored(h):{value:200})))].map(x=>namesOnly(x,e=>events.push(e.status+' '+e.reasonCode)));
        const ath=Object.fromEntries(s.map(x=>[x.meta.ticker,{ath:200,athDate:'2026-10-01',refDate:'2026-10-01',refClose:200,lastClose:100,lastDate:'2026-12-18',needsReseed:false,seededAt:'2026-10-01'}]));
        return W.buildUniverse({snapshots:s,excluded:new Map(s.map(x=>[x.meta.ticker,[NO_OFFICIAL]])),athEntries:ath,generatedAt:'2026-12-19T10:00:00.000Z'})};
      const first=feed(false),second=feed(true);console.log(JSON.stringify({first,second,events}))`;
    const got = child(true, code(F.asOf));
    for (const feed of [got.first, got.second]) {
      const rows = new Map(feed.rows.map((r) => [r.t, r])), aus = (t) => rows.get(t).aus.join(' ');
      assert.ok(held.length >= 13); assert.deepEqual([rows.get('FREE.X').d52, rows.get('FREE.X').ath], [-50, -50], 'without a hold both prices stay');
      for (const h of held) for (const t of [h.ticker, ...(h.listingAliases || [])]) for (const [on, key, label] of [[h.metrics.includes('fiftyTwoWeekHigh'), 'd52', '52-Wochen-Hoch'], [h.storeFields?.includes('ath'), 'ath', 'Allzeithoch']]) {
        if (on) { assert.equal(rows.get(t)[key] ?? null, null, t + ' ' + key); assert.match(aus(t), new RegExp(label + '.* nicht gezeigt, weil nicht belegt ist, dass die früheren Kurse')); }
        else assert.equal(rows.get(t)[key], -50, t + ' ' + key);
      }
      const r = exported(undefined, { 'filter/universum.json': feed }); assert.deepEqual(r.errors, []); assert.ok(r.rows >= feed.rows.length);
      feed.rows[0].aus.push('Der Kurs stammt von Yahoo.'); assert.match(exported(undefined, { 'filter/universum.json': feed }).errors.join(), /names the vendor/, 'a vendor word elsewhere is still refused');
    }
    const left = got.second.rows.find((r) => r.t === 'GONE.X'); assert.equal(left.d52 ?? null, null); assert.match(left.aus.join(' '), /52-Wochen-Hoch wird nicht gezeigt, weil nicht belegt ist/);
    assert.ok(got.events.length && got.events.every((e) => e === 'missing metric-held')); assert.ok(child(true, code('2027-07-01')).events.includes('stale metric-recheck-due'), 'a passed deadline is reported');
    assert.match(fs.readFileSync(path.join(ROOT, 'scripts/write-filter-universe.js'), 'utf8'), /stored = readJson\(path\.join\(namesDir, file\)\), other = namesOnly\(stored, reportFinancial\)/);
    // An official record takes the high from the stored snapshot too, with the hold of the pull.
    const raw = path.join(TMP, 'raw-held'); fs.cpSync(path.join(TMP, 'raw'), raw, { recursive: true });
    const s = JSON.parse(fs.readFileSync(path.join(raw, 'AAPL.json'), 'utf8')); s.metrics.fiftyTwoWeekHigh = { value: null, financialMissing: { reasonCode: 'metric-held', reason: holds[0].reason + ' Yahoo', caseId: 'x', originalVendorRow: null, revision: 'x' } };
    fs.writeFileSync(path.join(raw, 'AAPL.json'), JSON.stringify(s));
    const cell = JSON.parse(fs.readFileSync(path.join((await corpus(records, { raw })).out, 'AAPL.json'), 'utf8')).metrics.fiftyTwoWeekHigh;
    assert.equal(cell.value, null); assert.match(cell.financialMissing.reason, /^Abstand zum 52-Wochen-Hoch wird nicht gezeigt, weil nicht belegt ist/);
  });
  await check('switch on: an old quote shows no distance on a listing with its name only; the state and the day pass, no word and no figure of the vendor', () => {
    const code = `process.env.RUN_DATE_UTC='2026-12-18';const {namesOnly,NO_OFFICIAL}=require('./lib/official-only.js'),W=require('./scripts/write-filter-universe.js'),fresh='2026-12-18T15:30:00.000Z',old='2026-10-02T15:30:00.000Z';
      const snap=(t,time,hold,value=1e9)=>({meta:{ticker:t,name:'Firma',country:'Germany',marketCapReason:'Yahoo sagt nichts.',...(hold&&{stalePriceHold:{priceDay:hold}})},price:{regularMarketPrice:100,currencyUnit:'EUR'},marketCap:{value,source:'yahoo_quote',yahooValue:7,...(time&&{regularMarketTime:time})},metrics:{fiftyTwoWeekHigh:{value:200}}});
      const s=[snap('FRESH.X',fresh),snap('LIMIT.X','2026-12-09T15:30:00.000Z'),snap('BACK.X',fresh,'2026-02-05'),snap('OVER.X','2026-12-08T15:30:00.000Z'),snap('OLD.X',old),snap('EMPTY.X',old,null,null),snap('CLOSE.X',old),snap('HELD.X',null,'2026-02-05'),snap('BROKEN.X',null,'unknown')].map(x=>namesOnly(x));
      const ath=Object.fromEntries(s.map(x=>[x.meta.ticker,{ath:200,athDate:'2026-10-01',refDate:'2026-10-01',refClose:200,lastClose:100,lastDate:x.meta.ticker==='CLOSE.X'?'2026-10-02':'2026-12-17',needsReseed:false,seededAt:'2026-10-01'}]));
      console.log(JSON.stringify({s,feed:W.buildUniverse({snapshots:s,excluded:new Map(s.map(x=>[x.meta.ticker,[NO_OFFICIAL]])),athEntries:ath,generatedAt:'2026-12-18T22:00:00.000Z'})}))`;
    const { s, feed } = child(true, code), rows = new Map(feed.rows.map((r) => [r.t, r])), d52 = (t) => rows.get(t).d52 ?? null, aus = (t) => rows.get(t).aus.join(' ');
    for (const t of ['FRESH.X', 'LIMIT.X', 'BACK.X']) { assert.deepEqual([d52(t), rows.get(t).ath], [-50, -50], t); assert.doesNotMatch(aus(t), /Abstand zum/, t); }
    for (const [t, when] of [['OVER.X', ' vom 08.12.2026'], ['OLD.X', ' vom 02.10.2026'], ['EMPTY.X', ' vom 02.10.2026'], ['CLOSE.X', ' vom 02.10.2026'], ['HELD.X', ' vom 05.02.2026'], ['BROKEN.X', '']]) {
      assert.equal(d52(t), null, t); assert.ok(rows.get(t).aus.includes(`Abstand zum 52-Wochen-Hoch wird nicht gezeigt, die Kursmeldung${when} ist zu alt.`), t + ': ' + aus(t));
      assert.equal(rows.get(t).ath ?? null, t === 'CLOSE.X' ? null : -50, t + ': the all-time high rests on our own closes');
    }
    assert.match(aus('CLOSE.X'), /Abstand zum Allzeithoch wird nicht gezeigt, weil der letzte eigene Tageskurs vom 02\.10\.2026 älter als 7 Wochentage ist\./);
    assert.doesNotMatch(JSON.stringify(s), /yahoo/i); assert.ok(s.every((x) => x.marketCap.value === null));
    assert.deepEqual(exported(undefined, { 'filter/universum.json': feed }).errors, []);
    for (const x of child(false, code).s) assert.equal(x.marketCap.source, undefined, 'switch off: nothing is marked');
  });
  await check('switch on: a hold on a ratio of the vendor does not empty the official one', () => {
    const code = `const K=require('./lib/financial-known-cases.js'),t=require('./configs/financial-known-cases.json').reviewHolds.filter(h=>h.metrics.includes('pe')).map(h=>h.ticker);
      console.log(JSON.stringify(t.map(ticker=>[ticker,K.applyReviewHold({meta:{ticker},metrics:{pe:{value:9},fiftyTwoWeekHigh:{value:200}}},()=>{}).metrics.pe.value])))`;
    const on = child(true, code); assert.ok(on.some(([t]) => t === 'HNGE')); assert.deepEqual(on.filter(([, v]) => v !== 9), []);
    assert.ok(child(false, code).every(([, v]) => v === null), 'the ratio of the vendor stays held');
  });
  await check('barrier: a filter row names the ends of its periods, the ones of the record and only beside a figure', () => {
    const { differences } = require('../scripts/official-export-check.js');
    const s = firms.find((f) => Number.isFinite(f.metrics.priceSales?.value)), end = s.meta.mostRecentQuarter.slice(0, 10), ps = s.metrics.priceSales.value, t = s.meta.ticker;
    assert.deepEqual(differences({ t, ps, zb: end }, s), []);
    const loss = structuredClone(s); loss.metrics.pe = { value: null, loss: true };
    assert.deepEqual(differences({ t, peSt: 'verlust', zb: end }, loss), []); assert.ok(differences({ t, peSt: 'verlust' }, loss).some((d) => /beside peSt/.test(d))); assert.ok(differences({ t, peSt: 'verlust', zb: end }, s).includes('a loss the record does not carry'));
    for (const row of [{ t, ps }, { t, ps, zb: '2026-01-31' }, { t, zb: end }, { t, dy: s.metrics.dividendYield?.value ?? 1, zb: end }]) assert.ok(differences(row, s).some((d) => /beside/.test(d)), JSON.stringify(row));
  });
  await check('new reports: the newest report per firm after the store day; a gap, a block and half a file stop, the last day may still be missing', async () => {
    const { newReports, lateDays, readReports } = require('../scripts/official-new-reports.js');
    const text = (rows) => ['Description:           Daily Index of EDGAR Dissemination Feed by Company Name', '', 'Company Name                                                  Form Type   CIK         Date Filed  File Name', '-'.repeat(140),
      ...rows.map(([form, cik]) => 'SOME FIRM'.padEnd(62) + form.padEnd(12) + String(cik).padEnd(12) + '20261222    edgar/data/' + cik + '/0000000001-26-000001.txt')].join('\n');
    const many = Array.from({ length: 120 }, (_, i) => ['4', 9000 + i]), index = { 20261218: text([...many, ['10-Q', 1]]), 20261221: text([...many, ['10-Q', 2], ['8-K', 3], ['NT 10-Q', 4]]), 20261222: text([...many, ['10-K/A', 2]]), 20261223: null };
    const run = (more = {}, opt = {}) => newReports({ asOf: '2026-12-19', day: '2026-12-24', late: [], read: async (url) => { const d = /company\.(\d+)\.idx/.exec(url)[1], all = { ...index, ...more }; assert.ok(d in all, d); return all[d]; }, ...opt });
    const got = await run();
    assert.deepEqual(Object.entries(got.reports).map(([cik, r]) => [cik, r.form, r.filed, r.accn]), [['0000000002', '10-K/A', '2026-12-22', '0000000001-26-000001']]); assert.equal(got.through, '2026-12-22');
    await assert.rejects(run({ 20261221: null }), /2026-12-21 was not read in full/);
    await assert.rejects(run({ 20261218: null }, { day: '2026-12-22' }), /2026-12-18 was not read in full/);
    await assert.rejects(run({ 20261222: text(many.slice(0, 20)) }), /20 rows/);
    const late = await run({ 20261216: text([...many, ['10-Q', 5], ['10-Q', 2]]), 20261217: null, 20261215: text(many.slice(0, 20)) }, { late: ['2026-12-15', '2026-12-16', '2026-12-17'] });
    assert.deepEqual([late.withoutIndex, got.withoutIndex], [['2026-12-15', '2026-12-17'], []]); assert.deepEqual([late.reports['0000000005'].filed, late.reports['0000000002'].filed], ['2026-12-16', '2026-12-22'], 'a report on a day the store read without an index, and the later one of two');
    const on16 = { 20261216: text([...many, ['10-Q', 5], ['10-K/A', 6], ['10-Q', 7], ['10-Q', 8]]) }, has = (filed, accn = 'other') => ({ filed, accn }), known = new Map([['0000000005', has('2026-12-18')], ['0000000006', has('2026-12-18')], ['0000000007', has('2026-12-16', '0000000001-26-000001')], ['0000000008', has('2026-12-14')], ['0000000002', has('2026-12-18')]]);
    assert.deepEqual(Object.keys((await run(on16, { late: ['2026-12-16'], known })).reports).sort(), ['0000000002', '0000000006', '0000000008'], 'what the store has read is no unread report; a correction and a later day stay');
    const two = { 20261216: text([...many, ['10-K/A', 5], ['10-Q', 5]]) }; assert.equal((await run(two, { late: ['2026-12-16'], known: new Map([['0000000005', has('2026-12-18')]]) })).reports['0000000005'].form, '10-K/A', 'a read report beside it does not hide the correction');
    assert.equal((await run({ 20261218: null, 20261217: index[20261218] }, { late: ['2026-12-18'] })).through, '2026-12-22', 'a late day is not the day that has to be there');
    await assert.rejects(run({ 20261218: null, 20261217: null }, { late: ['2026-12-18'] }), /2026-12-17 was not read in full/);
    const read_ = readReports(STORE); assert.equal(read_.size, F.statements.filter((s) => s.status === 'ok').length); assert.equal(read_.get(F.statements[0].cik).accn, F.statements[0].newest.accn);
    const lacks = F.statements.map((s, i) => JSON.stringify(i ? s : { ...s, newest: { ...s.newest, missing: 'filing-not-in-companyfacts' } })); put('lacks/statements/statements.ndjson.gz', zlib.gzipSync(lacks.join('\n'))); assert.equal(readReports(put('lacks/store.json', storeOf())).has(F.statements[0].cik), false, 'a report without its figures is not read');
    const days = (more) => lateDays(put(`late-${folders++}.json`, storeOf(more)), F.asOf); assert.deepEqual(days({ daysWithoutIndex: ['2026-12-17', '2026-12-16'] }), ['2026-12-16', '2026-12-17']);
    for (const bad of [{ daysWithoutIndex: undefined }, { daysWithoutIndex: ['17.12.'] }, { daysWithoutIndex: ['2026-12-22'] }]) assert.throws(() => days(bad), /which days had no index/); assert.throws(() => days({ asOf: '2026-12-18' }), /no store of/);
  });
  await check('names only: no company figure of the vendor is taken', () => {
    const { namesOnly } = require('../lib/official-only.js');
    for (const s of Object.values(F.raw)) {
      const out = namesOnly(s);
      assert.deepEqual(Object.keys(out).sort(), ['annual', 'marketCap', 'meta', 'metrics', 'price', 'timeseries']);
      assert.equal(out.meta.ticker, s.meta.ticker); assert.equal(out.marketCap.value, null); assert.deepEqual([out.timeseries, out.annual], [{}, {}]);
      assert.ok(Object.keys(out.metrics).every((k) => k === 'fiftyTwoWeekHigh'));
    }
  });
  await check('barrier: why a listing left the exchange may name the price feed, a listing beside it may not', () => {
    const exit = (hinweis) => (b, x) => { x.listingExits[0].hinweis = hinweis; }, words = 'Der Anbieterbefund allein belegt kein Delisting.';
    assert.deepEqual(exported(exit(words)).errors, []); assert.deepEqual(exported((b, x) => { x.listingExits[0].grund = 'delisted-kein-yahoo-listing'; }).errors, []);
    assert.match(exported((b, x) => { x.rows.push({ ticker: firms[0].meta.ticker, reasonText: words }); }).errors.join(), /names the vendor/);
  });
  await check('switch on: a stored board day and the lists say whose figures they hold, and the hint on a newer report does not name the vendor', () => {
    const code = `const W=require('./scripts/write-board-history.js'),E=require('./scripts/write-findash-export.js');
      const day=W.buildBoardVintage('energy',{profitable:[],unprofitable:[]},'2026-12-19',{formulaVersion:null,generatedAt:null},null);
      const hint=E.newerReportHint({mostRecentQuarter:'2026-09-30'},{basis:'quarter',periodEnd:'2026-03-31'});
      console.log(JSON.stringify({mark:day.figuresSource??null,as:day.figuresAsOf??null,hint:hint?.reason??null}))`;
    const on = child(true, code), off = child(false, code);
    assert.deepEqual([on.mark, on.as, off.mark, off.as], ['official', F.asOf, null, null], 'without the mark the watcher would skip the market values every day');
    assert.match(off.hint, /laut Yahoo/); assert.ok(on.hint.length > 40); assert.doesNotMatch(on.hint, /yahoo|anbieter|lieferant/i);
    // The barrier refuses these two without the mark (above); here only that the writers set it.
    for (const f of ['write-excluded-list.js', 'write-umsatz-vergleich-export.js']) assert.match(fs.readFileSync(path.join(ROOT, 'scripts', f), 'utf8'), /\n {4}\.\.\.fileMark\(\),/, f);
  });
  await check('barrier refuses a file nobody has classed, an unreadable file and an export without figures', () => {
    assert.match(exported(undefined, { 'neu/liste.json': { rows: [] } }).errors.join(), /nobody has classed/);
    assert.match(exported(undefined, { 'survival.json': '{' }).errors.join(), /not readable/);
    assert.match(exported((b) => { b.profitable = []; }).errors.join(), /no figure of any row was compared/);
  });

  await check('barrier: one folder may keep the sources of before, with its four files of one run and unmarked', () => {
    const dir = path.join(TMP, SIDE.name);
    assert.deepEqual(sideErrors(dir), [], 'a day without the files is no error');
    for (const f of SIDE.files) put(SIDE.name + '/' + f, { generated_at: 'x', rows: [{ t: 'SAP.DE', mc: 2e11 }] });
    assert.deepEqual(sideErrors(dir), []);
    assert.match(sideErrors(path.join(TMP, 'raw')).join(), /only a folder bisherige-quellen/);
    put(SIDE.name + '/overview.json', {}); assert.match(sideErrors(dir).join(), /overview\.json: only/); fs.rmSync(path.join(dir, 'overview.json'));
    put(SIDE.name + '/index.json', { generated_at: 'y' }); assert.match(sideErrors(dir).join(), /files of different runs/); fs.rmSync(path.join(dir, 'index.json')); assert.match(sideErrors(dir).join(), /index\.json missing/);
    put(SIDE.name + '/universum.json', { figuresSource: 'official', rows: [] }); assert.match(sideErrors(dir).join(), /universum\.json: marked as official/);
  });

  await check('barrier: the command reads all three folders and says no with its exit code', () => {
    const { spawnSync } = require('node:child_process'), script = path.join(ROOT, 'scripts/official-export-check.js'), dir = path.join(TMP, 'cli-' + folders++);
    const mark = { figuresSource: 'official', figuresAsOf: F.asOf }, bad = { ticker: 'SAP.DE', marketCap: 1 }, board = (rows) => ({ ...mark, profitable: rows, unprofitable: [] });
    const run = (v1, scoring, side) => {
      const at = path.join(dir, String(folders++)); for (const [f, v] of [['v1/energy.json', v1], ['scoring/energy.json', scoring], [SIDE.name + '/index.json', side]]) put(path.relative(TMP, path.join(at, f)), v);
      if (!side.leak) for (const f of SIDE.files) put(path.relative(TMP, path.join(at, SIDE.name, f)), side);
      return spawnSync(process.execPath, [script, '--corpus', good.out, '--v1', path.join(at, 'v1'), '--scoring', path.join(at, 'scoring'), '--side', path.join(at, SIDE.name)], { encoding: 'utf8' }).status;
    };
    const fine = board(firms.map(row)), old = { generated_at: 'x' };
    assert.equal(run(fine, fine, old), 0); assert.equal(run(board([bad]), fine, old), 1); assert.equal(run(fine, board([bad]), old), 1); assert.equal(run(fine, fine, { ...old, leak: true }), 1);
    assert.equal(spawnSync(process.execPath, [script]).status, 2);
  });

  await check('workflow: the switch turns the run over, and the barrier stops it', () => {
    const steps = fs.readFileSync(path.join(ROOT, '.github/workflows/daily-pull.yml'), 'utf8').replace(/\r\n/g, '\n').split(/\n(?= {6}- )/).map((s) => s.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n'));
    const one = (re) => { const hits = steps.filter((s) => re.test(s)); assert.equal(hits.length, 1, String(re)); return hits[0]; };
    const barrier = one(/run: node scripts\/official-export-check\.js/), turn = one(/echo "W17_OFFICIAL_ONLY=1" >> "\$GITHUB_ENV"/);
    assert.match(barrier, /\n {8}if: env\.W17_OFFICIAL_ONLY == '1'\n/); assert.match(barrier, /--corpus snapshots --scoring outputs\/hypergrowth --report data-health\/official-contradictions\.json --side "\$RUNNER_TEMP\/bisherige-quellen"$/m);
    assert.match(one(/git add board-history\//), /\n {10}if \[ -f data-health\/official-contradictions\.json \]; then git add data-health\/official-contradictions\.json; fi\n/, 'the alerts of the day are kept with its boards');
    assert.match(turn, /\n {8}if: env\.W17_SWITCH == '1'\n/); assert.match(turn, /echo "W17_OFFICIAL_AS_OF=\$as_of" >> "\$GITHUB_ENV"/);
    for (const s of [barrier, turn]) assert.doesNotMatch(s, /continue-on-error|\|\| (?:true|echo|:)/);
  });

  await check('workflow: the store comes from the pointer and its dated archive only; whatever is missing, changed or of another day stops the step', async () => {
    await assert.rejects(assemble({ ...INPUT, fx: path.join(TMP, 'no-rates.json') }), /no-rates\.json/, 'the rates come from the store');
    const shadow = spawnSync(process.execPath, [path.join(ROOT, 'scripts/official-snapshot-shadow.js'), '--snapshots', path.join(TMP, 'raw'), ...['statements', 'dates', 'size', 'admission'].flatMap((k) => ['--' + k, INPUT[k]]), '--ciks', INPUT.ciks, '--as-of', F.asOf, '--fx', path.join(TMP, 'no-rates.json'), '--out', path.join(TMP, 'shadow-rates')], { encoding: 'utf8' });
    assert.equal(shadow.status, 1); assert.match(shadow.stderr, /no-rates\.json/, 'on the command line too');
    const tarOf = (content, file = 'store.json') => { const dir = path.join(TMP, 'tar-' + folders++); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, file), typeof content === 'string' ? content : JSON.stringify(content)); const r = spawnSync('tar', ['-czf', 'a.tar.gz', file], { cwd: dir }); assert.equal(r.status, 0); return fs.readFileSync(path.join(dir, 'a.tar.gz')); };
    const name = `official-store-${F.asOf}.tar.gz`, sha = (b) => require('node:crypto').createHash('sha256').update(b).digest('hex'), full = tarOf(storeOf());
    const release = (archive, pointer = {}, as = name) => { const dir = path.join(TMP, 'release-' + folders++); fs.mkdirSync(dir); if (archive) fs.writeFileSync(path.join(dir, as), archive); if (pointer) fs.writeFileSync(path.join(dir, 'official-store.json'), typeof pointer === 'string' ? pointer : JSON.stringify({ schema: 'official-store-pointer/v1', name, asOf: F.asOf, sha256: archive ? sha(archive) : '0'.repeat(64), ...pointer })); return openStore(dir, TMP); };
    const fine = release(full); assert.deepEqual([fine.status, fine.asOf], [0, F.asOf], fine.said); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(fine.store, 'store.json'), 'utf8')), storeOf());
    const cut = full.subarray(0, full.length - 20), cases = { 'no pointer': [release(full, null), /the pointer official-store\.json is not there/], 'half a pointer': [release(full, '{"name":'), /the pointer cannot be read/], 'no checksum': [release(full, { sha256: undefined }), /names no checksum/],
      'the name of before': [release(full, { name: 'store.tar.gz' }, 'store.tar.gz'), /names no store: store\.tar\.gz/], 'a path as name': [release(full, { name: '../' + name }), /names no store/], 'no archive': [release(null), /is not there/],
      'other bytes': [release(full, { sha256: '0'.repeat(64) }), /is not the archive the pointer names/], 'half an archive': [release(cut), /cannot be unpacked/], 'an archive without store.json': [release(tarOf(storeOf(), 'other.json')), /store\.json cannot be read/], 'no store.json that can be read': [release(tarOf('{"schema":')), /store\.json cannot be read/], 'another day': [release(tarOf(storeOf({ asOf: '2026-12-18' }))), /holds figures of 2026-12-18/] };
    for (const [what, [r, message]] of Object.entries(cases)) { assert.deepEqual([r.status, r.asOf], [1, null], what + ': ' + r.said); assert.match(r.said, /::error::official store: /, what); assert.match(r.said, message, what); }
    const flow = fs.readFileSync(path.join(ROOT, '.github/workflows/daily-pull.yml'), 'utf8'), step = flow.split('name: Official figures only (')[1].split('- name:')[0];
    assert.equal(flow.split('official-fx').length, step.split('official-fx').length, 'the rates are read behind the switch only'); assert.match(step, /official-new-reports\.js --store "\$store\/store\.json" /);
    assert.match(step, /official-corpus\.js --store "\$store\/store\.json" /); assert.match(step, /--fx "\$store\/official-fx\.json" /);
  });

  await check('workflow: every copy into the public tree is known, and the scored part passes the barrier first', () => {
    const steps = fs.readFileSync(path.join(ROOT, '.github/workflows/daily-pull.yml'), 'utf8').replace(/\r\n/g, '\n').split(/\n(?= {6}- )/);
    const code = (s) => s.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    const copies = steps.map(code).filter((s) => /git push origin gh-pages/.test(s)).flatMap((s) => s.match(/\b(?:cp|mv|rsync|tar) [^;|&\n]*/g)).map((c) => c.trim());
    assert.deepEqual(copies, [
      'cp ../index.html . 2>/dev/null', 'cp -r ../outputs/. outputs/ 2>/dev/null', // before the scoring: macro, pull counts, report dates, no company figure
      'cp ../outputs/hypergrowth/*.json outputs/hypergrowth/', 'cp -r ../outputs/findash-export/v1/. outputs/findash-export/v1/', // read by the barrier
      `cp -r "$RUNNER_TEMP/${SIDE.name}" outputs/findash-export/${SIDE.name}`, // the one exception
      'cp -r ../_public/board-history outputs/board-history', 'cp ../_public/rank-ic-report.json outputs/rank-ic/rank-ic-report.json', // rank and score of the same boards; returns
      'cp "../$rel" "$rel"', // the state of the run
    ]);
    const at = (re) => steps.findIndex((s) => re.test(code(s)));
    assert.ok(at(/official-export-check\.js .*--side "\$RUNNER_TEMP\/bisherige-quellen"/) >= 0);
    assert.ok(at(/official-export-check\.js/) < at(/cp -r \.\.\/outputs\/findash-export\/v1/) && at(/official-export-check\.js/) > at(/write-filter-universe\.js(?! --)/));
  });

  await check('poison of the whole run: names and prices stay, every company figure is another one, and compare finds one changed figure', () => {
    const from = path.join(TMP, 'raw'), to = path.join(TMP, 'falsified'), r = poisonExport.write(from, to), { namesOnly } = require('../lib/official-only.js');
    assert.equal(r.files, Object.keys(F.raw).length);
    for (const t of Object.keys(F.raw)) {
      const a = F.raw[t], b = JSON.parse(fs.readFileSync(path.join(to, safeSnapshotFilename(t)), 'utf8'));
      assert.deepEqual(namesOnly(b), JSON.parse(JSON.stringify(namesOnly(a))), t);
      const kept = (x, y) => Object.keys(x || {}).flatMap((k) => (x[k] !== null && typeof x[k] === 'object' ? kept(x[k], y?.[k]).map((p) => k + '.' + p) : typeof x[k] === 'number' && x[k] === y?.[k] ? [k] : []));
      assert.ok(kept(a, a).length > 100, t);
      assert.deepEqual(kept({ ...a, price: 0, external: 0 }, b).filter((p) => !/^metrics\.(?:fiftyTwoWeekHigh|target|recommendation|numberOfAnalyst|forwardPE)|^marketCap\.regularMarketTime|^meta\.tradingFx/.test(p)), [], t);
    }
    assert.throws(() => poisonExport.write(from, to), /not empty/);
    const one = path.join(TMP, 'one'), two = path.join(TMP, 'two');
    for (const [dir, g] of [['one', 1], ['two', 1]]) put(dir + '/v1/a.json', { generated_at: dir, rows: [{ t: 'X', g }] });
    assert.deepEqual(poisonExport.compare(one, two).differs, []);
    put('two/v1/a.json', { rows: [{ t: 'X', g: 2 }] }); put('two/v1/b.json', {});
    assert.deepEqual(poisonExport.compare(one, two).differs.sort(), ['v1/a.json', 'v1/b.json']);
  });

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' failed' : 'all green');
  process.exitCode = failed ? 1 : 0;
})();
