'use strict';
// tests/fr-official-view.test.js: official annual figures of French listings from DILA's open data (W17, shadow). Source of the fixtures: tests/fixtures/fr-dila/README.md.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { baueZip } = require('./helpers/zip-fixture.js');
const { openPackage, entriesOf, LIMITS } = require('../lib/esef-package.js');
const { scan } = require('../lib/xml-scan.js');
const { readReport, numberOf, yearsOf, figureOf, anchorsOf } = require('../lib/ixbrl-facts.js');
const { listingOf, buildView, viewErrors, growthOf, readMetadata, isLei } = require('../lib/fr-official-view.js');
const { main } = require('../scripts/write-fr-official-view.js');

const LEI = '969500ABCDEFGHIJKL12', T = { ns: '2024-03-27' };
/** Archive with right checksums (the shared builder leaves them at zero). */
function zipOf(files, spoil) {
  const buf = baueZip(files.map(([name, inhalt]) => ({ name, inhalt })));
  let at = 0;
  for (const [name, inhalt] of files) {
    buf.writeUInt32LE(spoil ? 1 : zlib.crc32(Buffer.from(inhalt)), at + 14);
    at += 30 + Buffer.byteLength(name) + buf.readUInt32LE(at + 18);
  }
  return buf;
}
const ctx = (id, start, end, more = '') => `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier scheme="http://standards.iso.org/iso/17442">${LEI}</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:startDate>${start}</xbrli:startDate><xbrli:endDate>${end}</xbrli:endDate></xbrli:period>${more}</xbrli:context>`;
const SEGMENT = '<xbrli:scenario><xbrldi:explicitMember dimension="ifrs-full:SegmentsAxis">x:A</xbrldi:explicitMember></xbrli:scenario>';
const fact = (name, c, text, more = '') => `<ix:nonFraction name="${name}" contextRef="${c}" unitRef="EUR" decimals="-5" scale="6" format="ixt:num-dot-decimal" ${more}>${text}</ix:nonFraction>`;
const line = (label, name, a, b, more) => `<tr><td>${label}</td><td>${fact(name, 'Y', a, more)}</td><td>${fact(name, 'P', b, more)}</td></tr>`;
const BASE = [line('Net sales', 'ifrs-full:Revenue', '1,203.0', '1,000.0'), line('Operating profit', 'ifrs-full:ProfitLossFromOperatingActivities', '120.0', '90.0'), line('Net loss, Group share', 'ifrs-full:ProfitLossAttributableToOwnersOfParent', '30.0', '20.0', 'sign="-"')];
/** A small tagged report. */
const report = (lines = BASE, { unit = 'iso4217:EUR', contexts = ctx('Y', '2025-04-01', '2026-03-31') + ctx('P', '2024-04-01', '2025-03-31'), hidden = '', doctype = '' } = {}) => `<?xml version="1.0" encoding="UTF-8"?>${doctype}
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:ix="http://www.xbrl.org/2013/inlineXBRL" xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:xbrldi="http://xbrl.org/2006/xbrldi" xmlns:iso4217="http://www.xbrl.org/2003/iso4217" xmlns:ixt="http://www.xbrl.org/inlineXBRL/transformation/2020-02-12" xmlns:ifrs-full="https://xbrl.ifrs.org/taxonomy/${T.ns}/ifrs-full" xmlns:own="http://www.example.com/2026"><body>
<div style="display:none"><ix:header><ix:hidden>${hidden}</ix:hidden><ix:resources>${contexts}<xbrli:unit id="EUR"><xbrli:measure>${unit}</xbrli:measure></xbrli:unit></ix:resources></ix:header></div>
<table>${lines.join('\n')}</table></body></html>`;
const META = { name: 'FIRM', isin: 'FR0000000001', lei: LEI, ticker: 'FIRM', types: ['003000'], file: 'ACT/2026/06/FCACT000001_20260630.zip' }, WHO = { ticker: 'FIRM.PA', name: 'Firm SA' };
const pack = (xhtml, more = []) => zipOf([['firm/META-INF/reportPackage.json', '{}'], ['firm/reports/firm-2026-03-31-fr.xhtml', xhtml], ...more]);
const read = (xhtml, { meta = {}, more } = {}) => listingOf(WHO, { metadata: { ...META, ...meta }, bytes: pack(xhtml, more), fileDate: '2026-06-30' });
const swap = (i, next) => BASE.map((l, k) => (k === i ? next : l));

test('one row: exact sign, scale, unit and both years of the same report', () => {
  const { row } = read(report());
  assert.deepEqual([row.start, row.end, row.startYearBefore, row.endYearBefore, row.currency, row.code, row.lei], ['2025-04-01', '2026-03-31', '2024-04-01', '2025-03-31', 'EUR', 'FR0000000001', LEI]);
  assert.deepEqual(row.revenue, { value: 1203000000, unit: 'EUR', derivation: 'reported-12M', element: 'ifrs-full:Revenue', label: 'Net sales', form: 'annual report (ESEF)', filed: '2026-06-30', url: 'https://echanges.dila.gouv.fr/OPENDATA/AMF/' + META.file, uncertainty: 50000 });
  assert.deepEqual([row.revenueYearBefore.value, row.revenueGrowth, row.operatingIncome.value, row.netIncome.value, row.yearBefore.netIncome.value], [1000000000, { value: 20.3, unit: 'percent' }, 120000000, -30000000, -20000000]);
  assert.deepEqual(row.grossProfit, { value: null, reason: 'element-not-tagged' });
  assert.equal(row.attribution, 'Source: Info-financiere.gouv.fr/DILA, https://echanges.dila.gouv.fr/OPENDATA/AMF/ACT/2026/06/FCACT000001_20260630.zip, FCACT000001_20260630.zip, 2026-06-30');
});
test('a figure with a dimension is never taken', () => {
  const contexts = ctx('Y', '2025-04-01', '2026-03-31') + ctx('P', '2024-04-01', '2025-03-31') + ctx('S', '2025-04-01', '2026-03-31', SEGMENT), part = `<tr><td>Segment</td><td>${fact('ifrs-full:Revenue', 'S', '700.0')}</td></tr>`;
  assert.equal(read(report([...BASE, part], { contexts })).row.revenue.value, 1203000000, 'the part beside the total changes nothing');
  assert.equal(readReport(report([...BASE, part], { contexts })).dimensional, 1);
  assert.deepEqual(read(report([part, ...BASE.slice(1)], { contexts })), { reason: 'no-revenue-in-the-newest-year', detail: 'element-not-tagged' }, 'the part alone is no total');
});
test('two values for one element, period and unit empty the figure, also when they only differ by rounding', () => {
  const twice = (text, more = '') => read(report([...BASE, `<tr><td>Again</td><td>${fact('ifrs-full:ProfitLossFromOperatingActivities', 'Y', text, more)}</td></tr>`])).row.operatingIncome;
  assert.equal(twice('120.0').value, 120000000, 'the same value twice is one value');
  assert.deepEqual(twice('130.0'), { value: null, reason: 'two-different-values' });
  assert.deepEqual(twice('120.04'), { value: null, reason: 'two-values-that-differ-by-rounding' });
  assert.deepEqual(twice('120.0', 'sign="-"'), { value: null, reason: 'two-different-values' });
  const again = report([...BASE, line('Again', 'ifrs-full:Revenue', '1,300.0', '1,000.0')]);
  assert.deepEqual(read(again), { reason: 'no-revenue-in-the-newest-year', detail: 'two-different-values' });
});
test('a wrong unit proves no amount of money', () => {
  assert.deepEqual(read(report(BASE, { unit: 'xbrli:shares' })), { reason: 'no-revenue-in-the-newest-year', detail: 'unit-is-not-a-currency' });
  assert.deepEqual(read(report(BASE, { unit: 'own:EUR' })), { reason: 'no-revenue-in-the-newest-year', detail: 'unit-is-not-a-currency' }, 'the namespace decides, not the letters');
  assert.equal(read(report(BASE, { unit: 'iso4217:USD' })).row.currency, 'USD');
});
test('without the year before there is no row; a period that does not adjoin is not the year before', () => {
  const only = [`<tr><td>Net sales</td><td>${fact('ifrs-full:Revenue', 'Y', '1,203.0')}</td></tr>`];
  assert.deepEqual(read(report(only)), { reason: 'no-revenue-a-year-before', detail: 'year-before-not-in-the-report' });
  const gap = ctx('Y', '2025-04-01', '2026-03-31') + ctx('P', '2024-01-01', '2024-12-31');
  assert.equal(read(report(BASE, { contexts: gap })).reason, 'no-revenue-a-year-before');
  const short = ctx('Y', '2025-04-01', '2026-03-31') + ctx('P', '2024-04-09', '2025-03-31');
  assert.deepEqual(read(report(BASE, { contexts: short })).row.revenueGrowth, { value: null, reason: 'years-of-different-length' });
  const long = ctx('Y', '2024-10-01', '2026-03-31') + ctx('P', '2023-10-01', '2024-09-30');
  assert.equal(read(report(BASE, { contexts: long })).row, undefined, 'eighteen months are no year');
});
test('an element of the company\'s own fills no cell and is named with its anchor', () => {
  const lines = swap(1, line('Recurring profit', 'own:Recurring', '120.0', '90.0'));
  const def = `<link:linkbase xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink"><link:definitionLink xlink:type="extended"><link:loc xlink:label="a" xlink:href="x.xsd#ifrs-full_ProfitLossFromOperatingActivities"/><link:loc xlink:label="b" xlink:href="y.xsd#own_Recurring"/><link:definitionArc xlink:arcrole="http://www.esma.europa.eu/xbrl/esef/arcrole/wider-narrower" xlink:from="a" xlink:to="b"/></link:definitionLink></link:linkbase>`;
  assert.deepEqual(anchorsOf([def]), [{ wider: 'ifrs-full_ProfitLossFromOperatingActivities', narrower: 'own_Recurring' }]);
  assert.deepEqual(read(report(lines), { more: [['firm/www.example.com/firm_def.xml', def]] }).row.operatingIncome, { value: null, reason: 'only-a-company-element', companyElement: 'own_Recurring', anchoredAs: 'part-of-ProfitLossFromOperatingActivities' });
  assert.deepEqual(read(report(lines)).row.operatingIncome, { value: null, reason: 'element-not-tagged' });
});
test('sales tagged as revenue from contracts with customers count only when no other revenue stands beside them, for both years', () => {
  const sales = line('Sales', 'ifrs-full:RevenueFromContractsWithCustomers', '1,100.0', '900.0'), of = (...more) => read(report([sales, ...more, ...BASE.slice(1)]));
  assert.deepEqual([of().row.revenue.value, of().row.revenue.element, of().row.revenueYearBefore.element], [1100000000, 'ifrs-full:RevenueFromContractsWithCustomers', 'ifrs-full:RevenueFromContractsWithCustomers']);
  assert.deepEqual([of(BASE[0]).row.revenue.value, of(BASE[0]).row.revenueYearBefore.value], [1203000000, 1000000000], 'a tagged total wins');
  assert.equal(of(line('Other revenue', 'ifrs-full:OtherRevenue', '0.0', '0.0')).row.revenue.value, 1100000000);
  for (const name of ['OtherRevenue', 'RentalIncome', 'InsuranceRevenue', 'RevenueFromInterest']) assert.deepEqual(of(line('More', 'ifrs-full:' + name, '7.0', '6.0')), { reason: 'no-revenue-in-the-newest-year', detail: 'further-revenue-beside-the-total' }, name);
  const mixed = [`<tr><td>Sales</td><td>${fact('ifrs-full:Revenue', 'Y', '1.0')}</td></tr>`, sales, ...BASE.slice(1)];
  assert.equal(read(report(mixed)).reason, 'no-revenue-a-year-before', 'two years on two elements are not compared');
});
test('numbers: the declared format, scale and sign, and a fault for anything else', () => {
  const n = (text, format, scale = null, sign = null) => numberOf({ text, format, scale, sign });
  assert.deepEqual([n('44 052,1', 'num-comma-decimal', '6').value, n('44,052.1', 'num-dot-decimal', '6', '-').value, n('1.234', 'numdotdecimal', '6').value, n('1.234', 'num-comma-decimal', '6').value, n('4.35', 'num-dot-decimal', '9').value], [44052100000, -44052100000, 1234000, 1234000000, 4350000000]);
  assert.deepEqual([n('12', '').fault, n('twelve', 'numwordsen').fault, n('(12)', 'num-dot-decimal').fault, n('', 'num-dot-decimal').fault, n('1.2.3', null).fault, n('5', null, '6.5').fault, n('5', null, null, '+').fault], ['number-format-not-known', 'number-format-not-known', 'number-not-readable', 'number-not-readable', 'number-not-readable', 'scale-not-readable', 'sign-not-readable']);
  assert.deepEqual(read(report(swap(1, line('Operating profit', 'ifrs-full:ProfitLossFromOperatingActivities', '-', '90.0')))).row.operatingIncome, { value: null, reason: 'number-not-readable' });
  const hidden = fact('ifrs-full:GrossProfit', 'Y', '400.0') + fact('ifrs-full:GrossProfit', 'P', '300.0');
  assert.deepEqual(read(report(BASE, { hidden })).row.grossProfit, { value: null, reason: 'tagged-only-in-the-hidden-part' });
});
test('growth is empty when rounding can move it by a point', () => {
  assert.deepEqual(growthOf({ value: 3e6, uncertainty: 5e5 }, { value: 2e6, uncertainty: 5e5 }), { value: null, reason: 'rounding-uncertainty-too-large' });
  assert.deepEqual(growthOf({ value: 3e6 }, { value: 2e6 }), { value: null, reason: 'precision-not-stated' });
});
test('an archive with a hostile path, a wrong checksum or an absurd size is refused as a whole', () => {
  const good = ['firm/reports/a.xhtml', report()], code = (files, limits, spoil) => { try { openPackage(zipOf(files, spoil), limits); return null; } catch (e) { return e.code; } };
  assert.equal(code([good]), null);
  for (const name of ['../../evil.js', 'firm/../../evil', '/etc/passwd', 'C:/evil', 'firm\\..\\evil', 'a\u0000b']) assert.equal(code([good, [name, 'x']]), 'hostile-path-in-the-archive', name);
  assert.equal(code([good], undefined, true), 'archive-unreadable');
  assert.equal(code([good, ['firm/big', 'x'.repeat(5000)]], { ...LIMITS, entry: 4000 }), 'archive-too-large');
  assert.equal(code([good, ['firm/big', '0'.repeat(50000)]], { ...LIMITS, ratioFrom: 1000, ratio: 20 }), 'archive-too-large');
  assert.equal(code([good, ['firm/reports/b.xhtml', report()]]), 'several-reports-in-the-package');
  assert.equal(openPackage(zipOf([['firm-2026.xhtml', report()]])).path, 'firm-2026.xhtml', 'a page alone in the archive is the report');
  assert.equal(code([['a.xhtml', report()], ['b.xhtml', report()]]), 'several-reports-in-the-package');
  assert.equal(code([['firm/readme.txt', 'x']]), 'no-report-in-the-package');
  const lying = zipOf([good]); lying.writeUInt32LE(100, lying.indexOf(Buffer.from('PK\x01\x02', 'latin1')) + 24);
  assert.throws(() => openPackage(lying), { code: 'archive-unreadable' }, 'never more bytes than the directory promised');
  assert.throws(() => entriesOf(Buffer.from('not an archive')), { code: 'archive-unreadable' });
  const wrapped = (...inner) => zipOf(inner.map((b, i) => ['sent/' + i + '.zip', b])), one = zipOf([good]);
  assert.deepEqual([openPackage(wrapped(one)).wrapped, openPackage(wrapped(one)).path], [true, 'sent/0.zip!firm/reports/a.xhtml'], 'one layer around the package is opened');
  for (const bad of [wrapped(one, one), wrapped(wrapped(one))]) assert.throws(() => openPackage(bad), { code: 'no-report-in-the-package' });
  assert.throws(() => openPackage(wrapped(zipOf([good, ['../evil', 'x']]))), { code: 'hostile-path-in-the-archive' }, 'the inner archive is checked too');
});
test('XML with its own declarations or broken order proves nothing', () => {
  const bomb = report(BASE, { doctype: '<!DOCTYPE html [<!ENTITY a SYSTEM "file:///etc/passwd">]>' });
  assert.equal(read(bomb).reason, 'document-type-with-declarations');
  assert.equal(read(report(BASE, { doctype: '<!DOCTYPE html>' })).row.revenue.value, 1203000000);
  assert.equal(read(report().replace('</table>', '')).reason, 'not-well-formed');
  assert.throws(() => scan('<a><b></a></b>', {}), { code: 'not-well-formed' });
  assert.equal(read('<html xmlns="http://www.w3.org/1999/xhtml"><body>No tags</body></html>').reason, 'no-tagged-report');
});
test('the filing must name the ticker, be an annual report and hold one company', () => {
  assert.deepEqual(read(report(), { meta: { ticker: 'OTHER' } }), { reason: 'filing-names-another-ticker', detail: 'OTHER' });
  assert.deepEqual(read(report(), { meta: { types: ['004000'] } }), { reason: 'not-an-annual-report', detail: '004000' });
  assert.deepEqual(read(report(), { meta: { file: META.file.replace('.zip', '.pdf') } }), { reason: 'no-machine-readable-report', detail: 'pdf' });
  const page = (xhtml) => listingOf(WHO, { metadata: { ...META, file: META.file.replace('.zip', '.xhtml') }, bytes: Buffer.from(xhtml), fileDate: '2026-06-30' });
  assert.deepEqual([page(report()).row.revenue.value, page('<html xmlns="http://www.w3.org/1999/xhtml"/>').reason], [1203000000, 'no-tagged-report'], 'a bare page is read too');
  assert.equal(read(report(), { meta: { lei: '9695000000000000XX99' } }).reason, 'report-of-another-company');
  const other = (more) => listingOf(WHO, { metadata: null, issuer: { ...META, types: ['006000'], file: 'ACT/2026/12/FCACT000009_20261201.pdf', ...more }, file: META.file, bytes: pack(report()), fileDate: '2026-06-30' });
  assert.deepEqual([other().row.joinedBy, other().row.revenue.url, read(report()).row.joinedBy], ['lei-in-another-filing', 'https://echanges.dila.gouv.fr/OPENDATA/AMF/' + META.file, 'metadata-of-the-filing']);
  assert.equal(other({ lei: null }).reason, 'filing-not-joined-by-an-identifier');
  assert.equal(other({ lei: '9695000000000000XX99' }).reason, 'report-of-another-company');
});
test('the list checks itself, and the script writes nothing when the check fails', () => {
  const good = { ...WHO, filing: { metadata: META, bytes: pack(report()), fileDate: '2026-06-30' } }, none = { ticker: 'NONE.PA', name: 'None', filing: null };
  const view = buildView({ listings: [good, none], asOf: '2026-12-26', generatedAt: 'x' });
  assert.deepEqual(viewErrors(view), []);
  assert.deepEqual([view.schema, view.country, view.currency, view.counts, view.without], ['country-official-view/v1', 'fr', 'EUR', { listings: 2, rows: 1, without: 1 }, [{ ticker: 'NONE.PA', reason: 'no-annual-report-in-the-open-data' }]]);
  const broken = (change) => { const v = structuredClone(view); change(v.rows[0], v); return viewErrors(v); };
  assert.deepEqual(broken((r) => { r.netIncome.unit = 'USD'; }), ['FIRM.PA: netIncome']);
  assert.deepEqual(broken((r) => { r.revenue = { value: null, reason: 'x' }; }), ['FIRM.PA: revenue']);
  assert.deepEqual(broken((r) => { r.grossProfit = { value: null }; }), ['FIRM.PA: grossProfit']);
  assert.deepEqual(broken((r) => { r.endYearBefore = '2025-03-30'; }), ['FIRM.PA: the two years do not adjoin']);
  assert.deepEqual(broken((r, v) => { v.asOf = '2026-06-01'; }), ['FIRM.PA: dates']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-')), out = path.join(dir, 'o', 'view.json');
  try {
    fs.writeFileSync(path.join(dir, 'listings.json'), JSON.stringify([{ ticker: 'A.PA', name: 'A' }, { ticker: 'A.PA', name: 'A' }]));
    assert.equal(main(['--in', dir, '--out', out, '--as-of', '2026-12-26']), 1);
    assert.equal(fs.existsSync(out), false);
    fs.writeFileSync(path.join(dir, 'listings.json'), JSON.stringify([{ ticker: 'A.PA', name: 'A', metadata: '../x.xml', package: 'FCACT1_20260101.zip', fileDate: '2026-01-01' }]));
    assert.throws(() => main(['--in', dir, '--out', out, '--as-of', '2026-12-26']), /file name/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const real = (name) => fs.readFileSync(path.join(__dirname, 'fixtures/fr-dila', name), 'utf8');
test('real filing, own metadata: Rémy Cointreau, year to March 2026', () => {
  const metadata = readMetadata(real('MD953635280_20260630.xml'));
  assert.deepEqual([metadata.name, metadata.ticker, metadata.isin, metadata.lei, metadata.types, metadata.file], ['REMY COINTREAU', 'RCO', 'FR0000130395', '5493004V6A3Z027YT216', ['300005', '003000'], '953/8888/01/FC953635280_20260630.zip']);
  const page = real('remy-cointreau-2026-03-31.xhtml'), { row } = listingOf({ ticker: 'RCO.PA', name: 'Rémy Cointreau SA' }, { metadata, bytes: pack(page), fileDate: '2026-06-30' });
  assert.deepEqual([row.start, row.end, row.startYearBefore, row.endYearBefore, row.currency, row.joinedBy], ['2025-04-01', '2026-03-31', '2024-04-01', '2025-03-31', 'EUR', 'metadata-of-the-filing']);
  assert.deepEqual([row.revenue, row.grossProfit, row.operatingIncome, row.netIncome].map((c) => c.value), [935300000, 615800000, 151500000, 78700000]);
  assert.deepEqual([row.revenueYearBefore, ...['grossProfit', 'operatingIncome', 'netIncome'].map((k) => row.yearBefore[k])].map((c) => c.value), [984600000, 694800000, 211000000, 121200000]);
  assert.deepEqual([row.revenue.element, row.revenueGrowth.value], ['ifrs-full:RevenueFromContractsWithCustomers', -5]);
  assert.equal(readReport(page).dimensional, 7, 'the parts of equity carry a dimension and are left out');
});
test('real filing joined by the LEI in another filing: Verallia tags no gross profit', () => {
  const issuer = readMetadata(real('MDBWR156015_20240328.xml')), file = '922/8888/01/FC922621024_20260326.xbri', who = { ticker: 'VRLA.PA', name: 'Verallia SA' }, bytes = pack(real('verallia-2025-12-31.xhtml'));
  const { row } = listingOf(who, { metadata: null, issuer, file, bytes, fileDate: '2026-07-10' });
  assert.deepEqual([row.revenue.value, row.revenueYearBefore.value, row.operatingIncome.value, row.netIncome.value, row.yearBefore.netIncome.value, row.joinedBy], [3331500000, 3456100000, 246300000, 90600000, 235700000, 'lei-in-another-filing']);
  assert.deepEqual(row.grossProfit, { value: null, reason: 'element-not-tagged' });
  assert.equal(listingOf(who, { metadata: issuer, bytes, fileDate: '2026-07-10' }).reason, 'not-an-annual-report', 'the news release itself is no annual report');
});
test('an LEI needs a right check number; one mistyped by the filer joins nothing', () => {
  assert.deepEqual(['5493004V6A3Z027YT216', '5493004V6A3Z027YT217', '5493004V6A3Z027TY216', '9'.repeat(20), '', null].map(isLei), [true, false, false, false, false, false]);
  const typo = readMetadata(real('MDBWR156015_20240328.xml').replace('5299007YZU978DE0ZY32', '5299007YZU978DE0YZ32'));
  assert.equal(typo.lei, null);
  assert.equal(listingOf({ ticker: 'VRLA.PA', name: 'Verallia SA' }, { metadata: null, issuer: typo, file: '922/8888/01/FC922621024_20260326.xbri', bytes: pack(real('verallia-2025-12-31.xhtml')), fileDate: '2026-07-10' }).reason, 'filing-not-joined-by-an-identifier');
  assert.throws(() => readMetadata(real('MDBWR156015_20240328.xml').replace('BWR/2024/03/', '../../')), { code: 'metadata-unreadable' });
});
