'use strict';

// Run standalone: node tests/official-fx.test.js  (no network)
// Fixtures: excerpts of the real ECB and H.10 files of 21.12.2026, and the meta block of two
// converted snapshots of the frozen data day 19.12.2026.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const fx = require('../lib/official-fx.js');
const { run, ECB_URL } = require('../scripts/fetch-official-fx.js');
const report = require('../scripts/official-fx-shadow-report.js');

const ROOT = path.resolve(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures', 'official-fx');
const read = (f) => fs.readFileSync(path.join(FIX, f), 'utf8');
const ecbXml = read('ecb-excerpt.xml');
const h10Xml = read('h10-excerpt.xml');
const SNAPS = JSON.parse(read('snapshot-meta-1219.json'));

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const tableFrom = (ecb = ecbXml, h10 = h10Xml) => fx.mergeStore(null,
  { ecb: fx.parseEcbXml(ecb), h10: fx.parseH10Xml(h10) }, '2026-12-22T00:00:00.000Z').table;
const close = (a, b) => assert.ok(Math.abs(a / b - 1) < 1e-12, `${a} != ${b}`);

test('ECB parser reads foreign currency per euro', () => {
  const p = fx.parseEcbXml(ecbXml);
  assert.deepEqual(Object.keys(p.dates).sort(), ['2026-12-17', '2026-12-18', '2026-12-21']);
  assert.equal(p.dates['2026-12-21'].USD, 1.0707);
  assert.equal(Object.keys(p.dates['2026-12-21']).length, 29);
  assert.equal(p.dates['2026-12-21'].TWD, undefined);
  assert.equal(p.dates['2026-12-21'].BGN, undefined);
});

test('ECB parser fails on truncation, zero rate, changed layout', () => {
  assert.throws(() => fx.parseEcbXml(ecbXml.slice(0, ecbXml.length - 40)), /complete/);
  assert.throws(() => fx.parseEcbXml(ecbXml.replace('rate="1.0707"', 'rate="0"')), /positive/);
  assert.throws(() => fx.parseEcbXml(ecbXml.replace('currency="USD" rate="1.0707"', 'currency="USD" kurs="1.0707"')), /layout/);
});

test('H.10 parser takes the direction from the series and skips ND and index series', () => {
  const p = fx.parseH10Xml(h10Xml);
  assert.deepEqual(p.quote, { AUD: 'usdPerUnit', EUR: 'usdPerUnit', NZD: 'usdPerUnit', GBP: 'usdPerUnit', JPY: 'perUsd', TWD: 'perUsd' });
  assert.equal(p.dates['2026-12-18'].TWD, 33.14);
  assert.equal(p.dates['2026-12-18'].AUD, 0.6475);
  assert.equal(p.dates['2026-09-07'], undefined, 'a holiday (ND) is not a rate');
  assert.equal(p.dates['2026-12-18'].VEB, undefined);
  assert.equal(fx.parseH10Xml(h10Xml, { since: '2026-12-16' }).dates['2026-12-15'], undefined);
});

test('H.10 parser fails loudly on an unknown series or a turned direction', () => {
  assert.throws(() => fx.parseH10Xml(h10Xml.replace('RXI_N.B.TA', 'RXI_N.B.XX')), /unknown series/);
  assert.throws(() => fx.parseH10Xml(h10Xml.replace('(USD per AUD)', '')), /no longer matches/);
  assert.throws(() => fx.parseH10Xml(h10Xml.replace('>Taiwan Dollar<', '>Taiwan Dollar (USD per TWD)<')), /no longer matches/);
  assert.throws(() => fx.parseH10Xml(h10Xml.replace('</message:MessageGroup>', '')), /truncated/);
});

test('ZIP package: the data member is unpacked, a missing one fails', () => {
  assert.equal(fx.h10XmlFromZip(makeZip('H10_data.xml', h10Xml)), h10Xml);
  assert.throws(() => fx.h10XmlFromZip(makeZip('other.xml', h10Xml)), /not in the package/);
});

test('usdPerUnit: ECB first, H.10 for Taiwan, subunits, never a later rate', () => {
  const t = tableFrom();
  const eur = fx.usdPerUnit('EUR', '2026-12-19', t);
  assert.deepEqual([eur.source, eur.rateDate, eur.ageDays, eur.usdPerUnit], ['ecb', '2026-12-18', 1, 1.0704]);
  const aud = fx.usdPerUnit('AUD', '2026-12-21', t);
  assert.equal(aud.source, 'ecb', 'AUD is in both sources; ECB wins by order');
  close(aud.usdPerUnit, t.rates.ecb['2026-12-21'].USD / t.rates.ecb['2026-12-21'].AUD);
  const twd = fx.usdPerUnit('TWD', '2026-12-21', t);
  assert.deepEqual([twd.source, twd.rateDate, twd.ageDays], ['h10', '2026-12-18', 3]);
  close(twd.usdPerUnit, 1 / 33.14);
  close(fx.usdPerUnit('GBp', '2026-12-18', t).usdPerUnit, fx.usdPerUnit('GBP', '2026-12-18', t).usdPerUnit / 100);
  close(fx.usdPerUnit('GBX', '2026-12-18', t).usdPerUnit, fx.usdPerUnit('GBp', '2026-12-18', t).usdPerUnit);
  close(fx.usdPerUnit('ILA', '2026-12-18', t).usdPerUnit, fx.usdPerUnit('ILS', '2026-12-18', t).usdPerUnit / 100);
  close(fx.usdPerUnit('ZAc', '2026-12-18', t).usdPerUnit, fx.usdPerUnit('ZAR', '2026-12-18', t).usdPerUnit / 100);
  assert.equal(fx.usdPerUnit('USD', '2026-12-18', t).usdPerUnit, 1);
});

test('usdPerUnit: no number with a named reason', () => {
  const t = tableFrom();
  const why = (c, d) => { const r = fx.usdPerUnit(c, d, t); assert.equal(r.ok, false); assert.equal(r.usdPerUnit, undefined); return r.reason; };
  assert.equal(fx.usdPerUnit('EUR', '2026-12-31', t).ageDays, 10);
  assert.equal(why('EUR', '2027-01-01'), 'rate-too-old');
  assert.equal(why('EUR', '2026-12-13'), 'no-rate');                 // only later rates exist
  assert.equal(why('BGN', '2026-12-21'), 'unknown-currency');        // replaced by the euro on 01.01.2026
  assert.equal(why('SAR', '2026-12-21'), 'unknown-currency');
  assert.equal(why('gbp', '2026-12-21'), 'unknown-currency');
  assert.equal(why('EUR', '2026-13-01'), 'bad-day');
  assert.equal(why(undefined, '2026-12-21'), 'unknown-currency');
});

test('a stale ECB currency falls to H.10, by order and not by value', () => {
  const t = tableFrom();
  delete t.rates.ecb['2026-12-18'];
  delete t.rates.ecb['2026-12-21'];
  t.rates.ecb = { '2026-12-01': t.rates.ecb['2026-12-17'] };
  assert.equal(fx.usdPerUnit('JPY', '2026-12-19', t).source, 'h10');
});

test('mandatory case: a Taiwan dollar amount added to an already converted record is converted', () => {
  const t = tableFrom();
  for (const [ticker, snap] of Object.entries(SNAPS)) {
    assert.equal(snap.meta.fxConverted, true, ticker);
    assert.equal(snap.meta.reportingCurrency, 'USD', ticker);
    const r = fx.convertOfficialAmount(1000, snap.meta.reportingCurrencyOriginal, 1e6, '2026-12-19', t);
    assert.equal(r.ok, true);
    close(r.value, 1000 * 1e6 / 33.14);
    assert.deepEqual([r.currency, r.originalCurrency, r.originalValue, r.unitScale, r.source, r.rateDate],
      ['USD', 'TWD', 1000, 1e6, 'h10', '2026-12-18']);
    close(r.rate, 1 / 33.14);
    // The record's flag must never decide: handing it over is an error, not "already done".
    assert.throws(() => fx.convertOfficialAmount(1000, 'TWD', 1e6, '2026-12-19', t, snap.meta), TypeError);
    assert.throws(() => fx.convertOfficialAmount(1000, 'TWD', 1e6, '2026-12-19', t, snap.meta.fxConverted), TypeError);
  }
});

test('an amount already marked converted is never converted again', () => {
  const t = tableFrom();
  const once = fx.convertOfficialAmount(5, 'EUR', 1e3, '2026-12-18', t);
  close(once.value, 5 * 1e3 * 1.0704);
  assert.equal(fx.convertOfficialAmount(once.value, 'USD', 1, '2026-12-21', t, once), once);
  assert.equal(fx.convertOfficialAmount(5, 'EUR', 1e3, '2026-12-18', t, once).reason, 'mark-does-not-match-amount');
  assert.equal(fx.convertOfficialAmount(once.value + 1, 'USD', 1, '2026-12-18', t, once).reason, 'mark-does-not-match-amount');
});

test('convertOfficialAmount: subunit with scale, and fail closed', () => {
  const t = tableFrom();
  close(fx.convertOfficialAmount(250, 'GBp', 1e3, '2026-12-18', t).value, 250 * 1e3 * fx.usdPerUnit('GBP', '2026-12-18', t).usdPerUnit / 100);
  assert.equal(fx.convertOfficialAmount(-3, 'USD', 1e6, '2026-12-18', t).value, -3e6);
  for (const [value, ccy, scale, reason] of [[null, 'EUR', 1, 'value-not-finite'], [NaN, 'EUR', 1, 'value-not-finite'],
    ['5', 'EUR', 1, 'value-not-finite'], [5, 'EUR', undefined, 'unknown-unit-scale'], [5, 'EUR', 100, 'unknown-unit-scale'],
    [5, 'SAR', 1, 'unknown-currency']]) {
    const r = fx.convertOfficialAmount(value, ccy, scale, '2026-12-18', t);
    assert.deepEqual([r.ok, r.reason, r.value], [false, reason, undefined]);
  }
});

test('store: a changed rate is a revision, the first value stays', () => {
  const t = tableFrom();
  const again = fx.mergeStore(t, { ecb: fx.parseEcbXml(ecbXml), h10: fx.parseH10Xml(h10Xml) }, 'later');
  assert.deepEqual([again.added, again.revised], [0, 0]);
  const changed = fx.mergeStore(t, { ecb: fx.parseEcbXml(ecbXml.replace('rate="1.0707"', 'rate="1.0800"')), h10: fx.parseH10Xml(h10Xml) }, 'later');
  assert.equal(changed.revised, 1);
  assert.equal(changed.table.rates.ecb['2026-12-21'].USD, 1.0707);
  assert.deepEqual(changed.table.revisions, [{ source: 'ecb', date: '2026-12-21', currency: 'USD', rate: 1.08, previous: 1.0707, seenAt: 'later' }]);
  assert.equal(fx.usdPerUnit('EUR', '2026-12-21', changed.table).usdPerUnit, 1.08);
  const third = fx.mergeStore(changed.table, { ecb: fx.parseEcbXml(ecbXml.replace('rate="1.0707"', 'rate="1.0800"')), h10: fx.parseH10Xml(h10Xml) }, 'x');
  assert.equal(third.revised, 0);
});

// Full-size answers for the fetch run: the real newest rows repeated over 60 weekdays.
const DAYS = [];
for (let d = Date.parse('2026-12-21'); DAYS.length < 60; d -= 86400000) {
  if (![0, 6].includes(new Date(d).getUTCDay())) DAYS.push(new Date(d).toISOString().slice(0, 10));
}
const fullEcb = (days = DAYS, edit = (x) => x) => {
  const row = /<Cube time="2026-12-21">([\s\S]*?)<\/Cube>/.exec(ecbXml)[1];
  return ecbXml.slice(0, ecbXml.indexOf('<Cube time=')) + days.map((d) => `<Cube time="${d}">${edit(row)}</Cube>`).join('')
    + '</Cube></gesmes:Envelope>';
};
const fullH10 = () => h10Xml.replace(/<kf:Series [\s\S]*?<\/kf:Series>/g, (series) => {
  const name = /SERIES_NAME="([^"]*)"/.exec(series)[1];
  if (!name.includes('.B') || name.startsWith('JRX')) return series;
  const obs = DAYS.map((d) => `<frb:Obs OBS_STATUS="A" OBS_VALUE="33.14" TIME_PERIOD="${d}" />`).join('\n');
  return series.replace(/<frb:Obs [\s\S]*\/>/, obs);
});
// The excerpt has 6 H.10 currencies; the run needs 18, so the fetch tests add the other listed series.
const manyH10 = () => {
  const base = fullH10();
  const jpy = [...base.matchAll(/<kf:Series [\s\S]*?<\/kf:Series>/g)].map((m) => m[0]).find((s) => s.includes('RXI_N.B.JA'));
  const extra = Object.entries(fx.H10_SERIES)
    .filter(([name, v]) => v && v[1] === 'perUsd' && !['RXI_N.B.JA', 'RXI_N.B.TA'].includes(name))
    .map(([name, v]) => jpy.replace('RXI_N.B.JA', name).replace('CURRENCY="JPY"', `CURRENCY="${v[0]}"`));
  return base.replace('</frb:DataSet>', extra.join('') + '</frb:DataSet>');
};
const NOW = new Date('2026-12-22T06:00:00Z');
const getter = (ecb, h10) => async (url) => (url === ECB_URL ? Buffer.from(ecb) : makeZip('H10_data.xml', h10));

test('fetch run: writes once, leaves the store untouched when a source fails or shrinks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'official-fx-'));
  const out = path.join(dir, 'official-fx.json');
  try {
    const first = await run({ out, now: NOW, get: getter(fullEcb(), manyH10()) });
    assert.ok(first.added > 2000);
    const before = fs.readFileSync(out, 'utf8');
    const rejects = async (ecb, h10, pattern, now = NOW) => {
      await assert.rejects(run({ out, now, get: getter(ecb, h10) }), pattern);
      assert.equal(fs.readFileSync(out, 'utf8'), before);
    };
    await assert.rejects(run({ out, now: NOW, get: async () => { throw new Error('HTTP 503'); } }), /503/);
    await rejects('<html>maintenance</html>', manyH10(), /complete/);
    await rejects(fullEcb(DAYS.slice(0, 10)), manyH10(), /only 10 dates/);
    await rejects(fullEcb(DAYS.slice(1)), manyH10(), /newer than the newest fetched/);
    await rejects(fullEcb(DAYS.filter((_, i) => i !== 5)), manyH10(), /missing from the source/);
    await rejects(fullEcb(DAYS, (row) => row.replace(/<Cube currency="(JPY|CZK|DKK|GBP|HUF)"[^>]*\/>/g, '')), manyH10(), /only 24 currencies/);
    await rejects(fullEcb(['2027-01-05', ...DAYS]), manyH10(), /in the future/);
    await rejects(fullEcb(), fullH10(), /only 6 currencies/);
    await rejects(fullEcb(), manyH10(), /more than 14 days old/, new Date('2027-01-10T00:00:00Z'));
    fs.writeFileSync(out, '{broken');
    await assert.rejects(run({ out, now: NOW, get: getter(fullEcb(), manyH10()) }), SyntaxError);
    assert.equal(fs.readFileSync(out, 'utf8'), '{broken');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('shadow report: pence, missing currency, bands and both directions', () => {
  const t = tableFrom();
  const gbp = fx.usdPerUnit('GBp', '2026-12-19', t).usdPerUnit;
  const meta = (ticker, rep, trd, repRate, trdRate) => ({ ticker, reportingCurrencyOriginal: rep, tradingCurrencyOriginal: trd, fxRateApplied: repRate, tradingFxRateApplied: trdRate });
  const r = report.build({
    day: '2026-12-19', table: t, board: new Set(['A', 'GONE']), pipelineRates: { GBP: gbp * 100 },
    metas: [meta('A', 'GBp', 'GBp', gbp * 1.01, gbp), meta('B', 'SAR', 'SAR', 0.27, 0.27), ...Object.values(SNAPS).map((s) => s.meta)],
  });
  assert.deepEqual([r.listings, r.boardListings, r.boardWithoutSnapshot], [4, 1, 1]);
  close(r.currencies.find((c) => c.currency === 'GBp').pipeline, gbp);
  assert.deepEqual(r.currencies.filter((c) => c.official === null).map((c) => [c.currency, c.listings]), [['SAR', 1]]);
  assert.deepEqual(r.moves.board.reporting, { comparable: 1, notComparable: 0, noOfficial: 0, over: [1, 0] });
  assert.deepEqual(r.moves.all.reporting.over, [2, 1], '2330.TW moves by 0.5 %, the older AVMPF rate by more than 2 %');
  assert.equal(r.moves.all.either.noOfficial, 1);
  assert.match(report.markdown(r), /Currencies without an official rate: 1 of 4/);
});

test('shadow: nothing that computes or shows a board number reads the official FX store', () => {
  // configs/snapshot-field-classes.json only lists the store. lib/official-snapshot.js takes the rate as an input and names the store in its label; tests/official-snapshot.test.js keeps it out of the chain.
  const own = ['lib/official-fx.js', 'scripts/fetch-official-fx.js', 'scripts/official-fx-shadow-report.js', 'lib/official-snapshot.js', 'configs/snapshot-field-classes.json', 'scripts/official-snapshot-shadow.js',
    'lib/official-store-inputs.js', 'scripts/official-store-inputs.js', 'scripts/official-store-build.js', 'scripts/official-store-pack.js', '.github/workflows/official-store.yml', // the daily store: off, run by its own workflow only (tests/official-store.test.js)
    '.github/workflows/daily-pull.yml']; // W17 switch: hands the rates of the store to the loader, only behind the switch
  const hits = [];
  let scanned = 0;
  const walk = (dir, deep) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, e.name);
      if (e.isDirectory()) { if (deep && e.name !== 'node_modules') walk(rel, true); continue; }
      if (!/\.(js|cjs|mjs|ya?ml|json|html|py|ps1)$/.test(e.name) || (dir === '.' && /^package/.test(e.name))) continue;
      scanned++;
      if (!own.includes(rel) && /official-fx/.test(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) hits.push(rel);
    }
  };
  walk('.', false);
  for (const dir of ['src', 'lib', 'scripts', '.github', 'config', 'configs']) {
    if (fs.existsSync(path.join(ROOT, dir))) walk(dir, true);
  }
  assert.ok(scanned > 200, 'the scan must see the repository, saw ' + scanned);
  assert.deepEqual(hits, []);
});

/** Minimal ZIP with one deflated member. */
function makeZip(name, content) {
  const data = zlib.deflateRawSync(Buffer.from(content));
  const size = Buffer.byteLength(content);
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20); central.writeUInt32LE(size, 24); central.writeUInt16LE(n.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + n.length, 12); end.writeUInt32LE(30 + n.length + data.length, 16);
  return Buffer.concat([local, n, data, central, n, end]);
}

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e && e.stack || e).split('\n').slice(0, 6).join('\n     ')); }
  }
  console.log(failed ? `\n${failed} FAILED` : `\nall ${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
