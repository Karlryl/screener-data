#!/usr/bin/env node
'use strict';
/**
 * scripts/official-store-pack.js: checks the parts of one data day and packs them into the store the switch of the daily pull reads (W17 step 10).
 *
 *   node scripts/official-store-pack.js --parts <folder of official-store-build.js> --inputs <input folder> --out <folder> --commit <40 hex>
 *     (--before <unpacked store before> | --first yes) [--min 1000] [--went-back AAA,BBB,CCC]
 *
 * Writes official-store-YYYY-MM-DD.tar.gz, its .sha256 and official-store.json, the pointer (name, asOf, sha256, size, commit). The pointer is to
 * be published last, after the published archive was fetched again and compared (--verify <archive> --pointer <file>). A dated archive is never
 * overwritten. The same parts give the same bytes: entries in order, no times, no names of a machine.
 * --went-back names the listings that may go out together because their newest period went back; exactly those the refusal names.
 * Exit 0 packed. 1 refused, every reason is named and nothing is written. 2 wrong arguments.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), crypto = require('node:crypto');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { loadManifest, unfinished, dayIsOver } = require('../lib/official-store-inputs.js');

const POINTER = 'official-store.json', MIN_ADMITTED = 1000, SHARE_OF_BEFORE = 0.9, OPEN_AT_MOST = 0.1;
/** Of the admitted firms so many have a row in cash.json at least; on 2026-12-19 it was 93 %, the rest was not on the official list. Since then every firm has a row whose figures the list does not refuse. */
const CASH_AT_LEAST = 0.8;
/** So many of the admitted listings have a figure in these two cells at least; on 2026-12-19 it was 88 % for cash and 84 % for the operating cash flow. */
const CASH_CELLS = [['balance', 'cash'], ['cash', 'operatingCashFlowTtm']], CELLS_AT_LEAST = 0.7;
/** The middle change of each figure that is compared (see figuresOf) since the store before stays within this factor; a wide bound, chosen by hand. */
const MIDDLE_FACTOR = 2;
/** From so many firms on whose newest period goes back at once, the reading is at fault and not the firm; a market value ten times as large or small counts the same way. */
const SEVERAL = 3, JUMP = 10;
/** What the switch unpacks: [file in the package, file in the parts folder]. */
const FILES = [['admission/listings.json'], ['admission/report.json'], ['cash.json'], ['ciks.json'], ['dates/listings.json'], ['dates/report.json'], ['eps.json'], ['official-fx.json'], ['rounding/changes.csv'], ['rounding/report.json'],
  ['size/listings.json'], ['size/report.json'], ['statements/report.json'], ['statements/statements.ndjson.gz']].map(([f]) => f);
const FROM_INPUTS = new Set(['ciks.json', 'official-fx.json']);
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex'), isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

/**
 * A tar archive whose bytes depend on the names and contents only.
 * @param {Array<[string, Buffer]>} files Path in the archive and content.
 * @returns {Buffer} The archive in ustar format.
 */
function tar(files) {
  const out = [];
  for (const [name, data] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (Buffer.byteLength(name) > 100) throw new Error('name too long for the archive: ' + name);
    const head = Buffer.alloc(512), field = (text, at) => head.write(text, at, 'latin1');
    field(name, 0); field('0000644\0', 100); field('0000000\0', 108); field('0000000\0', 116); field(data.length.toString(8).padStart(11, '0') + '\0', 124); field('00000000000\0', 136); field('        0', 148); field('ustar\x0000', 257);
    field([...head].reduce((s, b) => s + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    out.push(head, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return Buffer.concat([...out, Buffer.alloc(1024)]);
}
/** gzip without time and with the one byte for "unknown system", so that Windows and Linux write the same. */
function gzip(data) { const z = zlib.gzipSync(data, { level: 9 }); z[9] = 255; return z; }

/** Newest period end and the revenue of that quarter per firm of a statement store (firms whose figures are withheld are left out), its data days and its number of firms. */
function readStatements(packed) {
  const newest = new Map(), revenue = new Map(), days = new Set(); let firms = 0;
  for (const line of zlib.gunzipSync(packed).toString('utf8').split('\n')) { if (!line) continue; const s = JSON.parse(line); firms++; days.add(s.asOf); if (s.status === 'ok' && s.newest?.end) { newest.set(s.cik, s.newest.end); revenue.set(s.cik, s.quarters?.find((q) => q.end === s.newest.end)?.revenue?.value); } }
  return { newest, revenue, days: [...days], firms };
}
const middle = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
/** The figures of a store that are compared with those of the store before: name -> figure per listing. */
function figuresOf(listings, size, eps, cash, revenue) {
  const sizes = new Map(size.map((l) => [l.ticker, l])), rows = new Map((cash.rows || []).map((r) => [r.ticker, r])), of = (get) => new Map(listings.map((l) => [l.ticker, get(l)]));
  return { 'market value': of((l) => sizes.get(l.ticker)?.evidence?.marketCap?.value), 'earnings per share': of((l) => eps[l.ticker]?.value), revenue: of((l) => revenue.get(l.cik)),
    ...Object.fromEntries(CASH_CELLS.map(([part, cell]) => [cell, of((l) => rows.get(l.ticker)?.[part]?.[cell]?.value)])) };
}
const filled = (figures) => [...figures.values()].filter(Number.isFinite).length;
/** Quotients now / before of the listings that have a positive figure in both. */
const quotients = (now, before) => [...now].filter(([t, v]) => v > 0 && before.get(t) > 0).map(([t, v]) => [t, v / before.get(t)]);

/**
 * Reads and checks all parts.
 * @param {object} opt parts, inputs, before, first, min, maxOpen and minCash (shares of the firms), wentBack (tickers, see the head), now.
 * @returns {{reasons: string[], files: Array<[string, Buffer]>, store: object|null}} Every reason against packing; without one the files and the content of store.json.
 */
function check({ parts, inputs, before, first, min = MIN_ADMITTED, maxOpen = OPEN_AT_MOST, minCash = CASH_AT_LEAST, wentBack: named = [], now = Date.now() }) {
  const reasons = [], files = [], data = {};
  const no = (key, text) => reasons.push(key + ': ' + text);
  const build = path.join(parts, 'build.json');
  if (!fs.existsSync(build)) return { reasons: ['part-missing: build.json, the build did not run to its end'], files, store: null };
  const report = JSON.parse(fs.readFileSync(build, 'utf8')), { asOf } = report, m = loadManifest(inputs);
  if (!isDay(asOf)) return { reasons: ['part-of-another-day: build.json has no day'], files, store: null };
  if (!dayIsOver(asOf, now)) no('day-not-over', asOf);
  const missing = unfinished(m, asOf);
  if (missing.length) no('inputs-not-complete', missing.join(', '));
  if (JSON.stringify(report.open) !== JSON.stringify(m.open)) no('inputs-changed-since-the-build', 'the open list is another one');
  if (fs.existsSync(path.join(parts, 'admission', 'NOT-CURRENT.txt'))) no('part-not-complete', 'admission did not finish');
  for (const name of FILES) {
    const file = path.join(FROM_INPUTS.has(name) ? inputs : parts, name);
    if (!fs.existsSync(file) || !fs.statSync(file).size) { no('part-missing', name); continue; }
    const bytes = fs.readFileSync(file);
    files.push([name, bytes]);
    if (name.endsWith('.json')) { try { data[name] = JSON.parse(bytes.toString('utf8')); } catch { no('part-not-complete', name + ' cannot be read'); } }
  }
  if (reasons.some((r) => /^part-/.test(r))) return { reasons, files, store: null };

  const days = { 'admission/report.json': 1, 'cash.json': 1, 'dates/report.json': 1, 'eps.json': 1, 'size/report.json': 1, 'statements/report.json': 1 };
  for (const name of Object.keys(days)) if (data[name].asOf !== asOf) no('part-of-another-day', name + ' is of ' + data[name].asOf);
  if (data['rounding/report.json'].input?.asOf !== asOf) no('part-of-another-day', 'rounding/report.json is of ' + data['rounding/report.json'].input?.asOf);
  if (data['ciks.json'].fetchedAt?.slice(0, 10) !== asOf) no('part-of-another-day', 'ciks.json is of ' + data['ciks.json'].fetchedAt);
  for (const key of ['errors', 'newestNotRead']) if (data['statements/report.json'][key]?.length !== 0) no('part-not-complete', 'statements name ' + key);
  if (report.fxSha256 !== sha(files.find(([n]) => n === 'official-fx.json')[1])) no('inputs-changed-since-the-build', 'official-fx.json is not the table the parts were built with');
  let statements = { newest: new Map(), revenue: new Map(), days: [], firms: 0 };
  const packed = files.find(([n]) => n === 'statements/statements.ndjson.gz')[1];
  try { statements = readStatements(packed); } catch (e) { no('part-not-complete', 'statements/statements.ndjson.gz: ' + e.message); }

  if (statements.days.some((d) => d !== asOf)) no('part-of-another-day', 'statements/statements.ndjson.gz holds ' + statements.days.join(', '));
  if (data['rounding/report.json'].input?.firms !== statements.firms) no('part-not-complete', 'rounding looked at ' + data['rounding/report.json'].input?.firms + ' firms, the statements hold ' + statements.firms);
  if (files.find(([n]) => n === 'rounding/changes.csv')[1].toString('utf8').trim().split('\n').length < 2) no('part-not-complete', 'rounding/changes.csv has no row');   // 706 on 2026-12-19

  let admitted = data['admission/listings.json'].filter((l) => l.admitted === true);
  const { newest } = statements, dated = new Set(data['dates/listings.json'].map((l) => l.ticker)), size = new Map(data['size/listings.json'].map((l) => [l.ticker, l])), eps = data['eps.json'].firms || {}, bad = [], foreignPrice = [], olderClassPrice = [];
  const bare = admitted.filter((l) => !newest.has(l.cik) || !dated.has(l.ticker));
  if (bare.length) no('part-not-complete', bare.length + ' admitted listings without statements or dates, first ' + bare.slice(0, 5).map((l) => l.ticker).join(', '));
  if (Object.keys(eps).length !== admitted.length || admitted.some((l) => !Object.hasOwn(eps, l.ticker))) no('eps-of-other-firms', Object.keys(eps).length + ' in eps.json, ' + admitted.length + ' admitted');
  for (const l of admitted) {
    const s = size.get(l.ticker), worth = s?.evidence?.marketCap?.priceDay;
    // A listing without a share count has no market value and no currency; every other price is in US dollars. Statements may be in another currency.
    if (s?.price && s.price.currency !== 'USD' && !(s.price.currency == null && s.evidence?.marketCap?.value == null)) foreignPrice.push(l.ticker + ' ' + s.price.currency);
    // The market value of the store and the price that later shows a split must rest on the same close. The value names the oldest day of all
    // share classes, so it may be older than that of the listing where another class was last traded before (named in store.json), never newer.
    if (!s?.price || !Number.isFinite(s.price.value) || s.price.value !== eps[l.ticker]?.price || !isDay(s.price.day) || s.price.day > asOf || (worth && !(worth <= s.price.day))) bad.push(l.ticker);
    else if (worth && worth < s.price.day) olderClassPrice.push(l.ticker);
  }
  if (foreignPrice.length) no('price-not-in-dollars', foreignPrice.length + ' listings, first ' + foreignPrice.slice(0, 5).join(', '));
  if (bad.length) no('price-differs', bad.length + ' listings with another price or price day in eps.json than in size, first ' + bad.slice(0, 5).join(', '));
  // One firm whose report or page does not come goes out alone; many at once are a fault of the reading.
  const listed = Object.keys(m.list.ciks).length, waiting = Object.keys(m.open).length;
  if (waiting > listed * maxOpen) no('too-many-open-firms', waiting + ' of ' + listed + ' firms are on the open list');
  const cikOf = new Map(admitted.map((l) => [l.ticker, l.cik]));
  const foreign = data['cash.json'].rows?.filter((r) => cikOf.has(r.ticker) && cikOf.get(r.ticker) !== r.cik) ?? null;
  if (!foreign || foreign.length) no('part-not-complete', foreign ? 'cash.json has figures of another firm for ' + foreign.map((r) => r.ticker).join(', ') : 'cash.json has no rows');
  const withCash = new Set((data['cash.json'].rows || []).map((r) => r.ticker)), cash = admitted.filter((l) => withCash.has(l.ticker)).length;
  if (cash < admitted.length * minCash) no('part-not-complete', 'cash.json has a row for ' + cash + ' of ' + admitted.length + ' admitted listings');
  const figures = figuresOf(admitted, data['size/listings.json'], eps, data['cash.json'], statements.revenue);
  if (minCash) for (const [, cell] of CASH_CELLS) if (filled(figures[cell]) < admitted.length * CELLS_AT_LEAST) no('part-not-complete', 'cash.json has ' + cell + ' for ' + filled(figures[cell]) + ' of ' + admitted.length + ' admitted listings');
  const openRows = admitted.filter((l) => m.open[l.cik]);
  if (openRows.length) no('open-firm-admitted', openRows.map((l) => l.ticker).join(', '));

  if (!before && !first) no('no-store-before', 'name the store before with --before, or say --first yes');
  if (named.length && !before) no('newest-period-went-back', '--went-back needs a store before');
  const wentBack = {}, lastPeriods = {}, jumps = [];
  if (before) {
    const read = (name) => JSON.parse(fs.readFileSync(path.join(before, ...name.split('/')), 'utf8')), store = read('store.json'), old = readStatements(fs.readFileSync(path.join(before, 'statements', 'statements.ndjson.gz'))), shown = read('admission/listings.json').filter((l) => l.admitted === true);
    if (!isDay(store.asOf) || !Number.isInteger(store.admitted)) throw new Error('the store before names no day or no number of admitted firms');
    if (!(store.asOf < asOf)) no('older-than-the-store-before', store.asOf);
    // A firm whose newest period goes back would show older figures as new ones: it goes out alone and stays out until the period is reached again.
    // Only periods that were shown count, and none after the day of that store: a mistyped end in the future must not hold a firm out.
    // A firm that is not admitted today keeps its last period in lastPeriods, so that a day out does not make the check forget it.
    const stood = store.wentBack || {}, last = store.lastPeriods || {}, ours = new Set(admitted.map((l) => l.cik)), was = new Map(shown.map((l) => [l.cik, old.newest.get(l.cik)]));
    for (const cik of [...new Set([...was.keys(), ...Object.keys(stood), ...Object.keys(last)])].sort()) {
      const best = [was.get(cik), stood[cik]?.was, last[cik]].filter((p) => p && p <= store.asOf).sort().at(-1), end = newest.get(cik);
      if (!best) continue;
      if (!ours.has(cik)) lastPeriods[cik] = best; else if (end < best) wentBack[cik] = { since: stood[cik]?.since || asOf, was: best, now: end };
    }
    const back = Object.entries(wentBack).filter(([cik]) => !stood[cik]), tickers = admitted.filter((l) => back.some(([cik]) => cik === l.cik)).map((l) => l.ticker).sort();
    const exactly = [...named].sort().join() === tickers.join();
    if ((back.length >= SEVERAL || named.length) && !exactly) no('newest-period-went-back', back.length + ' firms, first ' + back.slice(0, 5).map(([cik, x]) => cik + ' ' + x.was + ' -> ' + x.now).join(', ') + (tickers.length ? '. If this is right, start by hand with went_back (--went-back) ' + tickers.join(',') + ': exactly these listings go out, every other check stays' : '. None went back, so --went-back has to be empty'));
    const then = figuresOf(admitted, read('size/listings.json'), read('eps.json').firms, read('cash.json'), old.revenue);
    for (const [what, now_] of Object.entries(figures)) {
      const typical = middle(quotients(now_, then[what]).map(([, q]) => q));
      if (filled(now_) < filled(then[what]) * SHARE_OF_BEFORE) no('far-fewer-figures-than-before', what + ': ' + filled(now_) + ', before ' + filled(then[what]));
      if (typical !== null && !(typical <= MIDDLE_FACTOR && typical >= 1 / MIDDLE_FACTOR)) no('figures-on-another-scale', what + ' in the middle ' + typical.toPrecision(3) + ' times the store before');
    }
    jumps.push(...quotients(figures['market value'], then['market value']).filter(([, q]) => q >= JUMP || q <= 1 / JUMP).map(([t, q]) => ({ ticker: t, factor: Number(q.toPrecision(3)) })));
    if (jumps.length >= SEVERAL) no('figures-on-another-scale', jumps.length + ' market values ten times as large or small as before, first ' + jumps.slice(0, 5).map((x) => x.ticker).join(', '));
    const out = admitted.filter((l) => wentBack[l.cik]);
    if (out.length) {
      const replace = (name, value) => { files.find(([n]) => n === name)[1] = Buffer.from(JSON.stringify(value) + '\n'); }, gone = new Set(out.map((l) => l.ticker));
      replace('admission/listings.json', data['admission/listings.json'].map((l) => (gone.has(l.ticker) ? { ...l, admitted: false, failedPoints: [...(l.failedPoints || []), { point: 'store', reasons: ['newest-period-went-back:' + wentBack[l.cik].was + ':' + wentBack[l.cik].now] }] } : l)));
      replace('eps.json', { ...data['eps.json'], firms: Object.fromEntries(Object.entries(eps).filter(([t]) => !gone.has(t))) });
      admitted = admitted.filter((l) => !gone.has(l.ticker));
    }
    if (admitted.length < store.admitted * SHARE_OF_BEFORE) no('far-fewer-firms-than-before', admitted.length + ' admitted, before ' + store.admitted);
  }
  if (admitted.length < min) no('too-few-firms', admitted.length + ' admitted, at least ' + min);
  const ofAdmitted = (list) => Object.fromEntries(Object.entries(list).filter(([cik]) => admitted.some((l) => l.cik === cik)));
  const store = { schema: 'official-store/v1', asOf, listings: report.listings, admitted: admitted.length, scaleCompared: !!before, open: report.open, wentBack, lastPeriods, valueJumps: jumps, notInFacts: ofAdmitted(report.notInFacts), notListed: ofAdmitted(report.notListed), daysWithoutIndex: report.daysWithoutIndex, withoutSnapshot: report.withoutSnapshot, lapsedReadings: report.lapsedReadings, olderClassPrice, files: Object.fromEntries(files.map(([n, b]) => [n, sha(b)])) };
  return { reasons, files, store };
}

/**
 * Checks and packs.
 * @param {object} opt As check(), with out and commit.
 * @returns {{reasons: string[], pointer: object|null}} The pointer, or the reasons; with a reason nothing was written.
 */
function pack(opt) {
  const { reasons, files, store } = check(opt);
  if (!/^[0-9a-f]{40}$/.test(opt.commit || '')) reasons.push('commit-missing: the commit of the code is needed, 40 hex digits');
  const name = store && 'official-store-' + store.asOf + '.tar.gz';
  if (name && fs.existsSync(path.join(opt.out, name))) reasons.push('archive-already-there: ' + name + ' is never overwritten');
  if (reasons.length) return { reasons, pointer: null };
  const archive = gzip(tar([...files, ['store.json', Buffer.from(JSON.stringify({ ...store, commit: opt.commit }, null, 1) + '\n')]]));
  const pointer = { schema: 'official-store-pointer/v1', name, asOf: store.asOf, sha256: sha(archive), size: archive.length, commit: opt.commit };
  fs.mkdirSync(opt.out, { recursive: true });
  writeFileAtomic(path.join(opt.out, name), archive);
  writeFileAtomic(path.join(opt.out, name + '.sha256'), pointer.sha256 + '  ' + name + '\n');
  writeFileAtomic(path.join(opt.out, POINTER), JSON.stringify(pointer, null, 1) + '\n');
  return { reasons, pointer };
}

/** Compares an archive that was fetched again with the pointer. */
function verify(archive, pointerFile) {
  const p = JSON.parse(fs.readFileSync(pointerFile, 'utf8')), bytes = fs.readFileSync(archive), wrong = [];
  if (path.basename(archive) !== p.name) wrong.push('name');
  if (bytes.length !== p.size) wrong.push('size');
  if (sha(bytes) !== p.sha256) wrong.push('sha256');
  return wrong;
}

function main(argv) {
  const opt = {}, names = { '--parts': 'parts', '--inputs': 'inputs', '--out': 'out', '--commit': 'commit', '--before': 'before', '--first': 'first', '--min': 'min', '--went-back': 'wentBack', '--verify': 'verify', '--pointer': 'pointer' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || !argv[i + 1]) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (opt.verify && opt.pointer) { const wrong = verify(opt.verify, opt.pointer); if (wrong.length) { console.error('::error::[official-store-pack] the fetched archive differs from the pointer: ' + wrong.join(', ')); return 1; } console.log('same bytes'); return 0; }
  if (!opt.parts || !opt.inputs || !opt.out || (opt.first && (opt.first !== 'yes' || opt.before)) || (opt.min !== undefined && !(Number.isInteger(Number(opt.min)) && Number(opt.min) >= 0))) { console.error('usage: see the head of scripts/official-store-pack.js'); return 2; }
  const { reasons, pointer } = pack({ ...opt, wentBack: opt.wentBack?.split(','), min: opt.min === undefined ? MIN_ADMITTED : Number(opt.min) });
  if (reasons.length) { for (const r of reasons) console.error('::error::[official-store-pack] ' + r); return 1; }
  console.log(JSON.stringify(pointer));
  return 0;
}

if (require.main === module) { try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error('::error::[official-store-pack] ' + e.message); process.exitCode = 1; } }
module.exports = { FILES, POINTER, tar, gzip, check, pack, verify };
