'use strict';
// tests/sec-xbrl-instance.test.js: one filing's XBRL instance read into the shape of companyfacts (W17, shadow). Held against
// companyfacts on seven real filings by hand; the comparison stands in docs/w17/s4-sec.md.
const test = require('node:test'), assert = require('node:assert/strict');
const { readInstance, withInstances } = require('../lib/sec-xbrl-instance.js');
const { missingFilings } = require('../scripts/sec-instance-fetch.js');
const { filedStatements } = require('../lib/sec-official-statements.js');
const FILING = { cik: '0000000001', accn: 'q3', form: '10-Q', filed: '2026-11-03' };
const context = (id, cik, period, segment = '') => `<context id="${id}"><entity><identifier scheme="http://www.sec.gov/CIK">${cik}</identifier>${segment}</entity><period>${period}</period></context>`;
const span = (a, b) => `<startDate>${a}</startDate><endDate>${b}</endDate>`;
const doc = (facts) => `<?xml version="1.0"?><xbrl xmlns="http://www.xbrl.org/2003/instance" xmlns:iso4217="http://www.xbrl.org/2003/iso4217" xmlns:us-gaap="http://fasb.org/us-gaap/2026" xmlns:abc="http://abc.com/20260930">
${context('q', '0000000001', span('2026-07-01', '2026-09-30'))}${context('i', '0000000001', '<instant>2026-09-30</instant>')}
${context('sub', '0000000001', span('2026-07-01', '2026-09-30'), '<segment><xbrldi:explicitMember dimension="dei:LegalEntityAxis">abc:SubsidiaryMember</xbrldi:explicitMember></segment>')}
${context('other', '0000000002', span('2026-07-01', '2026-09-30'))}
<unit id="usd"><measure>iso4217:USD</measure></unit><unit id="sh"><measure>shares</measure></unit><unit id="mw"><measure>abc:MW</measure></unit>
<unit id="eps"><divide><unitNumerator><measure>iso4217:USD</measure></unitNumerator><unitDenominator><measure>shares</measure></unitDenominator></divide></unit>
${facts}</xbrl>`;
const fact = (name, ctx, unit, value, decimals = '-6') => `<us-gaap:${name} contextRef="${ctx}" decimals="${decimals}" id="f" unitRef="${unit}">${value}</us-gaap:${name}>`;

test('only the consolidated filer counts: no subsidiary, no segment, no other CIK, no own concept, no unknown unit', () => {
  const r = readInstance(doc(fact('Revenues', 'q', 'usd', '500000000') + fact('Revenues', 'sub', 'usd', '200000000') + fact('Revenues', 'other', 'usd', '300000000')
    + fact('Assets', 'i', 'usd', '9000000000') + fact('EarningsPerShareDiluted', 'q', 'eps', '-1.25', '2') + fact('WeightedAverageNumberOfDilutedSharesOutstanding', 'q', 'sh', '1000000') + fact('Assets', 'i', 'mw', '7')
    + '<abc:Special contextRef="q" decimals="0" unitRef="usd">5</abc:Special><us-gaap:NetIncomeLoss contextRef="q" unitRef="usd" xsi:nil="true"/>'), FILING);
  assert.deepEqual(r.concepts.Revenues, { USD: [{ start: '2026-07-01', end: '2026-09-30', val: 500000000, accn: 'q3', form: '10-Q', filed: '2026-11-03', route: 'filing-instance' }] });
  assert.deepEqual([Object.keys(r.concepts).sort().join(' '), Object.keys(r.concepts.Assets).join(' '), r.concepts.Assets.USD[0].start], ['Assets EarningsPerShareDiluted Revenues WeightedAverageNumberOfDilutedSharesOutstanding', 'USD', undefined]);
  assert.deepEqual([r.concepts.EarningsPerShareDiluted['USD/shares'][0].val, r.concepts.WeightedAverageNumberOfDilutedSharesOutstanding.shares[0].val, r.facts], [-1.25, 1000000, 4]);
});
test('a figure repeated in the text keeps its most precise form; a real contradiction keeps both', () => {
  const both = readInstance(doc(fact('Revenues', 'q', 'usd', '500000000', '-8') + fact('Revenues', 'q', 'usd', '512300000', '-5')), FILING);
  assert.deepEqual([both.concepts.Revenues.USD.map((f) => f.val), both.contradictions], [[512300000], 0]);
  const clash = readInstance(doc(fact('Revenues', 'q', 'usd', '500000000') + fact('Revenues', 'q', 'usd', '512000000')), FILING);
  assert.deepEqual([clash.concepts.Revenues.USD.length, clash.contradictions], [2, 1]);
});
test('a page that is no instance, or one without a fact of the filer, is an error and never an empty report', () => {
  assert.throws(() => readInstance('<html>Access denied</html>', FILING), /no XBRL instance/);
  assert.throws(() => readInstance(doc(fact('Revenues', 'other', 'usd', '1')), FILING), /no fact of CIK 1/);
  assert.throws(() => readInstance('<xbrl xmlns="http://www.xbrl.org/2003/instance"></xbrl>', FILING), /neither us-gaap nor dei/);
  assert.equal(readInstance('<xbrl xmlns:dei="http://xbrl.sec.gov/dei/2026"></xbrl>', FILING).facts, 0, 'an amendment of the cover page alone has no statement');
});
test('the missing report fills its quarter, every figure that rests on it says so, and a carried filing is not added twice', () => {
  const row = (end, val, accn, filed, start) => ({ start, end, val, accn, filed, form: '10-Q' });
  const cf = { cik: 1, facts: { 'us-gaap': { Revenues: { units: { USD: [row('2026-06-30', 450e6 + 1, 'q2', '2026-08-04', '2026-04-01')] } } } } };
  const read = { accn: 'q3', ...readInstance(doc(fact('Revenues', 'q', 'usd', '500000000')), FILING) }, all = withInstances(cf, [read]);
  const o = filedStatements(all, { asOf: '2026-12-19' });
  assert.deepEqual(o.quarters.map((q) => [q.end, q.revenue.value, q.revenue.route]), [['2026-09-30', 500e6, 'filing-instance'], ['2026-06-30', 450e6 + 1, undefined]]);
  assert.equal(cf.facts['us-gaap'].Revenues.units.USD.length, 1, 'the input is not changed');
  assert.equal(withInstances(all, [read]).facts['us-gaap'].Revenues.units.USD.length, 2);
});
const half = (accn, end, filed, form = '10-Q') => ({ Assets: { units: { USD: [{ end, val: 5, accn, filed, form }] } }, NetIncomeLoss: { units: { USD: [{ start: end.slice(0, 5) + '01-01', end, val: 1, accn, filed, form }] } } });
test('only 10-Q and 10-K filings companyfacts lacks are fetched', () => {
  const recent = { form: ['10-Q', '8-K', '10-Q', '10-K', '10-Q'], reportDate: ['2026-09-30', '2026-09-30', '2026-06-30', '2021-12-31', '2026-10-31'], filingDate: ['2026-11-03', '2026-11-03', '2026-08-04', '2022-02-01', '2026-12-20'],
    accessionNumber: ['a', 'b', 'c', 'd', 'e'], primaryDocument: ['a.htm', 'b.htm', 'c.htm', 'd.htm', 'e.htm'], isInlineXBRL: [1, 1, 1, 1, 1] };
  const facts = { facts: { 'us-gaap': half('c', '2026-06-30', '2026-08-04') } };
  assert.deepEqual(missingFilings(facts, { filings: { recent } }, '2022-06-01', '2026-12-17').map((f) => f.accn), ['a']);
});
test('a filing counts as read when its own sheet and its own period are there, not when its number is (Tanger, Uniti)', () => {
  const recent = { form: ['10-Q', '10-K/A', '10-Q', '10-K', '10-Q'], reportDate: ['2026-09-30', '2025-12-31', '2026-06-30', '2025-12-31', '2026-03-31'], filingDate: ['2026-11-03', '2026-04-30', '2026-08-04', '2026-02-20', '2026-05-04'], accessionNumber: ['whole', 'amended', 'number', 'comparison', 'sheet'], primaryDocument: ['a.htm', 'b.htm', 'c.htm', 'd.htm', 'e.htm'], isInlineXBRL: [1, 1, 1, 1, 1] };
  const gaap = half('whole', '2026-09-30', '2026-11-03'), add = (c, f) => gaap[c].units.USD.push(f);
  gaap.Goodwill = { units: { USD: [{ end: '2026-06-30', val: 3, accn: 'number', filed: '2026-08-04', form: '10-Q' }] } };
  add('NetIncomeLoss', { start: '2025-01-01', end: '2025-12-31', val: 1, accn: 'amended', filed: '2026-04-30', form: '10-K/A' });   // the pay table of an amendment
  add('Assets', { end: '2026-03-31', val: 1, accn: 'sheet', filed: '2026-05-04', form: '10-Q' });
  add('Assets', { end: '2024-12-31', val: 1, accn: 'comparison', filed: '2026-02-20', form: '10-K' }); add('NetIncomeLoss', { start: '2024-01-01', end: '2024-12-31', val: 1, accn: 'comparison', filed: '2026-02-20', form: '10-K' });
  assert.deepEqual(missingFilings({ facts: { 'us-gaap': gaap } }, { filings: { recent } }, '2022-06-01', '2026-12-17').map((f) => f.accn), ['amended', 'number', 'comparison', 'sheet']);
  recent.reportDate[0] = '2026-11-03';   // SEC's list gives the filing day for the report day (Sonic Automotive)
  assert.ok(!missingFilings({ facts: { 'us-gaap': gaap } }, { filings: { recent } }, '2022-06-01', '2026-12-17').some((f) => f.accn === 'whole'));
});
test('the own file fills in what companyfacts holds of a filing in part, once; a filing it holds whole stays as it is', () => {
  const row = { start: '2026-07-01', end: '2026-09-30', val: 500e6, accn: 'q3', filed: '2026-11-03', form: '10-Q' }, read = { ...FILING, reportDate: '2026-09-30', ...readInstance(doc(fact('Revenues', 'q', 'usd', '500000000') + fact('Assets', 'i', 'usd', '9000000000')), FILING) };
  const all = withInstances({ facts: { 'us-gaap': { Revenues: { units: { USD: [row] } } } } }, [read]).facts['us-gaap'];
  assert.deepEqual([all.Revenues.units.USD.length, all.Assets?.units.USD.map((f) => f.val)], [1, [9e9]]);
  assert.equal(withInstances({ facts: { 'us-gaap': half('q3', '2026-09-30', '2026-11-03') } }, [read]).facts['us-gaap'].Revenues, undefined);
});
test('a quarterly report that tags its cover page only is read, and empty (funds until August 2022)', () => {
  const cover = doc('').replace('<xbrl ', '<xbrl xmlns:dei="http://xbrl.sec.gov/dei/2022" ').replace('</xbrl>', '<dei:EntityCentralIndexKey contextRef="i">0000000001</dei:EntityCentralIndexKey></xbrl>');
  assert.match(cover, /us-gaap/, 'the share class on the cover brings the namespace');
  assert.equal(readInstance(cover, FILING).facts, 0);
  assert.throws(() => readInstance(cover.replace(/<dei:EntityCentral.*?Key>/, ''), FILING), /no fact of CIK 1/, 'a file without its cover is an error');
  assert.throws(() => readInstance(cover.replace('</xbrl>', fact('Revenues', 'other', 'usd', '1') + '</xbrl>'), FILING), (e) => /no fact of CIK 1/.test(e.message) && e.code === 'NO_OWN_FACTS', 'and so is one with figures of somebody else only; the box of the newest report knows it by its code');
});
test('an amendment whose file has no figure of the filer itself is read, and empty', () => {
  assert.equal(readInstance(doc(fact('Revenues', 'other', 'usd', '1')), { ...FILING, form: '10-K/A' }).facts, 0);
});
const { officialStatements } = require('../lib/sec-official-statements.js');
/** A real firm without and with the report companyfacts lacks. */
const both = (name, accn) => { const c = require('./fixtures/sec-own-files/' + name + '.json'), facts = { facts: c.facts }, run = (f) => officialStatements(f, { asOf: '2026-12-19', prints: c.prints }); return { ...c, without: run(facts), with: run(withInstances(facts, [{ accn, concepts: c.own }])) }; };
test('Clorox, real: the annual report companyfacts lacks brings its own year and leaves the older ones as printed', () => {
  const c = both('clx', '0000021076-26-000034'), years = (o) => o.years.slice(0, 3).map((y) => [y.end, y.revenue.value / 1e6]);
  assert.deepEqual(years(c.with), [['2026-06-30', 6720], ['2025-06-30', 7104], ['2024-06-30', 7093]]);
  assert.equal(years(c.without)[0][0], '2025-06-30', 'without the report the newest year is missing');
});
test('Alnylam, real: the report read from its own file gives the quarter before another operating cash flow; neither version is shown', () => {
  const c = both('alny', '0001628280-26-028605'), cell = (o) => o.quarters.find((q) => q.end === '2025-03-31').operatingCashFlow;
  assert.equal(cell(c.without).value, -118314000, 'unread, the older version would stand unchallenged');
  assert.deepEqual([cell(c.with).value, cell(c.with).other], [null, [-118314000, -120312000]]);
});

test('a stored file without its note is named by every reader, and gets the note back', () => {
  const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), { spawnSync } = require('node:child_process'), { loadFacts } = require('../scripts/sec-official-report.js');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'own-file-')), cik = FILING.cik, accn = '0000000001-26-000003', out = path.join(dir, 'out'), at = path.join(out, cik, accn);
  try {
    for (const d of [path.join(dir, 'subs'), path.dirname(at)]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(dir, 'subs', cik + '.json.gz'), zlib.gzipSync(JSON.stringify({ filings: { recent: { form: ['10-Q'], accessionNumber: [accn], filingDate: ['2026-11-03'], reportDate: ['2026-09-30'], primaryDocument: ['a.htm'], isInlineXBRL: [1] } } })));
    fs.writeFileSync(at + '.xml.gz', zlib.gzipSync(doc(fact('Revenues', 'q', 'usd', '5'))));
    // Until 28.12.2026 the reader went by the notes and passed over the file without a word: 32 files of 28 firms in one run.
    const name = new RegExp('own XBRL file without its note, not read: ' + cik + '/' + accn + '\\.xml\\.gz');
    assert.throws(() => loadFacts({ sec: dir, instances: out }, cik), name);
    // The script for the printed pages names the firm and goes on with the next one.
    fs.writeFileSync(path.join(dir, 'firms.json'), JSON.stringify([{ ticker: 'A', cik, status: 'ok' }, { ticker: 'B', cik: '0000000002', status: 'ok' }])); for (const d of ['facts', 'print']) fs.mkdirSync(path.join(dir, d)); fs.writeFileSync(path.join(dir, 'facts', '0000000002.json.gz'), zlib.gzipSync(JSON.stringify({ cik: 2, facts: { 'us-gaap': {} } })));
    const pages = spawnSync(process.execPath, [path.join(__dirname, '../scripts/sec-statement-fetch.js'), '--sec', dir, '--listings', path.join(dir, 'firms.json'), '--as-of', '2026-12-19', '--print', path.join(dir, 'print'), '--instances', out], { encoding: 'utf8', env: { ...process.env, SEC_CONTACT: 'test@example.com' } });
    assert.equal(pages.status, 1); const { firms, failed } = JSON.parse(pages.stdout); assert.deepEqual([firms, failed.length], [2, 1], pages.stderr); assert.match(failed[0], name); assert.match(failed[0], /\/data\/\d+\//, 'lib/official-store-inputs.js finds the firm by this path');
    fs.writeFileSync(path.join(dir, 'wanted.json'), JSON.stringify([{ cik, accn }]));
    const r = spawnSync(process.execPath, [path.join(__dirname, '../scripts/sec-instance-fetch.js'), '--sec', dir, '--out', out, '--filings', path.join(dir, 'wanted.json')], { encoding: 'utf8', env: { ...process.env, SEC_CONTACT: 'test@example.com' } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(loadFacts({ sec: dir, instances: out }, cik)?.facts['us-gaap'].Revenues.units.USD.map((x) => [x.accn, x.val]), [[accn, 5]]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
