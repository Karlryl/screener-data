'use strict';
/**
 * scripts/sec-official-shares-report.js: market value of the US listings from official share counts (W17 step 5b, shadow).
 *
 * Reads the caches of scripts/sec-cover-fetch.js and scripts/sec-share-events-fetch.js, the filing lists and the frozen snapshots
 * from disk, and writes a store and a report; nothing in scoring or export reads them. From a snapshot only the price enters the
 * calculation; today's vendor market value is read afterwards, to describe the difference.
 *
 *   node scripts/sec-official-shares-report.js --cache <dir> --subs <dirs, by comma> --universe <filter/universum.json>
 *     --snapshots <dir> --prices <prices/YYYY-MM-DD.json> --as-of YYYY-MM-DD [--run-log <log of the daily pull>] [--out outputs/sec-shares]
 *     [--print <printed statements by CIK and quarter>] [--faces <rendered statement pages by CIK and filing>] [--facts <company facts by CIK>]
 *
 * The last two give the wording of the balance sheets; without them a listing called "Class A" gets a value only from tagged zeros.
 * Output, in a folder without a finished run: <out>/shares.ndjson.gz (one line per firm), <out>/listings.json, <out>/skipped.json, <out>/sample.csv and last <out>/report.json: without it the run is not complete.
 * Exit 0, 2 on wrong arguments; an unreadable input throws.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { symbolKey, newestCover, officialMarketValue } = require('../lib/sec-official-shares.js');
const { actionsAfter } = require('../lib/sec-share-events.js');
const { PERIODIC, allCovers, receiptsOf, filerFiles, listOf } = require('./sec-share-events-fetch.js');
const { statementPages, readPage } = require('../lib/sec-statement-page.js');
const { inStartList } = require('../lib/us-start-list.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const NOT_CARRIED_OUT = require('../configs/share-events-not-carried-out.json').entries;

const FLOOR = 800e6, OUTSIDE = 0.05, SEED = 20261222, STEPS = [0.001, 0.005, 0.01, 0.02, 0.05, 0.1];
const readGz = (file) => JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b));
const count = (list, key) => { const out = {}; for (const x of list) { const k = key(x); out[k] = (out[k] || 0) + 1; } return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1])); };
const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null);

/**
 * The listings a daily pull left out for their size, as its log names them.
 * @param {string} log Log text of the run. @returns {Map<string, number>} Ticker to the vendor's market value in USD, rounded to 10 million as printed.
 */
function skippedInLog(log) {
  const out = new Map();
  for (const m of log.matchAll(/(\S+) skipped: mcap=(\d+\.\d+)B < \$[\d.]+B/g)) out.set(m[1], Number(m[2]) * 1e9);
  return out;
}

/**
 * Why today's vendor value lies elsewhere, judged by the vendor's own two share counts and the shape of the difference.
 * @param {object} row Listing with official result, `today`, `price` and the vendor's `shares` and `impliedShares`.
 * @returns {string} One cause; `unexplained` when none of the tests fits.
 */
function causeOf(row) {
  const total = row.classes.reduce((s, c) => s + c.value, 0), vendorCount = row.today / row.price, ratio = vendorCount / total;
  for (const n of [2, 3, 4, 5, 6, 7, 8, 10, 15, 20, 25, 50]) if (near(ratio, n, 0.03) || near(1 / ratio, n, 0.03)) return 'whole-number-factor:' + n;
  if (row.classes.length > 1 && near(vendorCount, total)) return 'vendor-values-all-classes-at-one-price';
  if (/^(20-F|40-F)/.test(row.form)) return 'count-of-a-yearly-report';
  const own = row.classes.find((c) => c.symbols.includes(symbolKey(row.ticker)));
  if (own && row.shares && near(row.shares, own.value, 0.02) && row.impliedShares && !near(row.impliedShares, total, 0.02)) return row.impliedShares > total ? 'vendor-adds-units-or-classes-not-on-the-cover' : 'vendor-implied-count-lower';
  if (row.shares && !near(row.shares, own ? own.value : total, 0.02)) return row.shares > (own ? own.value : total) ? 'vendor-count-higher' : 'vendor-count-lower';
  return 'unexplained';
}

/** Small seeded generator (mulberry32), so that the sample can be drawn again. */
function random(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** 25 firms: 8 with several classes, 5 with a split since 2025, 3 with receipts, the rest from all; drawn before any figure is looked at. */
function drawSample(rows, covers) {
  const next = random(SEED), firms = [...new Map(rows.filter((r) => r.accn).map((r) => [r.cik, r])).values()].sort((a, b) => a.cik.localeCompare(b.cik)), drawn = new Map();
  const split = (r) => (covers.get(r.cik) || []).some((c) => c.splits.some((s) => s.day >= '2025-01-01' && s.value > 0 && s.value !== 1 && !/LegalEntity|ConsolidatedEntities|SubsidiarySale|Preferred|Repurchase/.test(s.where)));
  const groups = [['several-classes', 8, (r) => r.classes.length > 1], ['split-since-2025', 5, split], ['receipts', 3, (r) => /^receipts/.test(r.reason || '')], ['any', 9, () => true]];
  for (const [group, size, test] of groups) { const pool = firms.filter((r) => test(r) && !drawn.has(r.cik)); for (let i = 0; i < size && pool.length; i++) { const [r] = pool.splice(Math.floor(next() * pool.length), 1); drawn.set(r.cik, { group, ...r }); } }
  return [...drawn.values()];
}

function load(opt) {
  const covers = allCovers(opt.cache), tickers = JSON.parse(fs.readFileSync(path.join(opt.cache, 'tickers.json'), 'utf8')).ciks, byTicker = new Map();
  for (const [cik, list] of Object.entries(tickers)) for (const t of list) byTicker.set(t, cik);
  const lists = new Map(filerFiles(opt.subs)), older = JSON.parse(fs.readFileSync(path.join(opt.cache, 'receipts.json'), 'utf8')), documents = new Map(), store = readGz(path.join(opt.cache, 'events.json.gz'));
  if (store.asOf !== opt.asOf || !store.checked) throw new Error('the texts of later filings end on ' + store.asOf + ', not on ' + opt.asOf);
  if (!store.following) throw new Error('the texts were stored without the sentences that follow a split: run the events step again');
  for (const d of store.documents) (documents.get(d.cik) || documents.set(d.cik, []).get(d.cik)).push(d);
  const prices = new Map(), day = JSON.parse(fs.readFileSync(opt.prices, 'utf8'));
  for (const [t, p] of Object.entries(day)) if (!t.includes('.')) prices.set(symbolKey(t), { price: p.close, currency: p.currency, day: p.asOf, source: 'price-file' });
  return { covers, tickers, byTicker, lists, older, documents, checked: store.checked, missing: store.missing, prices, stores: { print: opt.print, faces: opt.faces, facts: opt.facts } };
}

/**
 * Filings after the count that can go with new or withdrawn shares: a priced prospectus, a tender offer by the firm, unregistered sales.
 * They do not empty a value, because they do not say how many shares changed hands; the report counts how often they go with a gap.
 * @param {object[]} filings Filing list as { form, filed, items }. @param {string} countDay Date of the count. @param {string} asOf Data day.
 * @returns {string[]} The kinds found, sorted.
 */
function issueSigns(filings, countDay, asOf) {
  const found = new Set();
  for (const f of filings) if (f.filed >= countDay && f.filed <= asOf) { if (/^424B[1-57]$/.test(f.form)) found.add('prospectus'); if (/^SC TO-I/.test(f.form)) found.add('own-tender-offer'); if (/^8-K/.test(f.form) && /\b3\.02\b/.test(f.items || '')) found.add('unregistered-sale'); }
  return [...found].sort();
}

/**
 * The rows of the printed balance sheets of one firm: SEC's rendered pages first, else the store of the quarterly data sets.
 * @param {string} cik Ten digits. @param {string[]} accns Filings wanted. @param {{print?: string, faces?: string}} dirs Folders of the two stores.
 * @returns {Map<string, object[]>} Accession number to rows { concept, label, values }; a filing in neither store is left out.
 */
function balanceSheets(cik, accns, { print, faces }) {
  const out = new Map(), store = print ? path.join(print, cik) : null, page = (file) => zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');
  if (store && fs.existsSync(store)) for (const name of fs.readdirSync(store)) for (const [accn, statements] of accns.some((a) => !out.has(a)) ? Object.entries(readGz(path.join(store, name))) : []) {
    const rows = accns.includes(accn) ? statements.filter((s) => s.kind === 'balance').flatMap((s) => s.rows) : [];
    if (rows.length) out.set(accn, rows);
  }
  for (const accn of faces ? accns : []) {
    const dir = path.join(faces, cik, accn), summary = path.join(dir, 'FilingSummary.xml.gz');
    const files = fs.existsSync(summary) ? statementPages(page(summary)).balance.map((f) => path.join(dir, f + '.gz')) : [];
    if (files.length && files.every((f) => fs.existsSync(f))) out.set(accn, files.flatMap((f) => readPage(page(f)).rows));
  }
  return out;
}

/**
 * What could change the count of a firm and was not read: "nothing found" is only true where everything was looked at.
 * @param {object} cover Newest cover page. @param {{cik: string, covers: object[], filings: (object[]|null), checked: Object<string, string>, missing: object[], asOf: string}} seen
 *   Cover pages and filing list of the firm (null: not there), the firms whose later filings were looked through with the day from which, and texts that could not be loaded.
 * @returns {object[]} { what, form, filed, accn } each, empty when everything was read.
 */
function unreadFilings(cover, { cik, covers, filings, checked, missing, asOf }) {
  const known = new Set(covers.map((c) => c.accn)), named = (what) => ({ form, filed, accn }) => ({ what, form, filed, accn });
  if (!filings) return [{ what: 'filing-list' }];
  return [...filings.filter((f) => PERIODIC.test(f.form) && f.filed >= cover.filed && f.filed <= asOf && !known.has(f.accn)).map(named('newer-report')),
    ...(checked[cik] && checked[cik] <= cover.asOf ? [] : [{ what: 'texts-of-later-filings' }]), ...missing.filter((m) => m.cik === cik && m.filed <= asOf).map(named('text'))];
}

/** The counts of a firm's earlier reports from its company facts, one class only; none when the file or the figure is not there. */
function olderCounts(dir, cik, asOf) {
  const file = dir && path.join(dir, cik + '.json.gz');
  if (!file || !fs.existsSync(file)) return [];
  const byDay = new Map();
  for (const f of readGz(file).facts?.dei?.EntityCommonStockSharesOutstanding?.units?.shares || []) if (f.filed <= asOf && f.val > 0 && !byDay.has(f.end)) byDay.set(f.end, [{ class: '', value: f.val, day: f.end }]);
  return [...byDay.values()];
}

/** One firm; cached per CIK because all its listings share the value. */
function firmValue(cik, data, asOf) {
  const file = data.lists.get(cik), covers = data.covers.get(cik) || [], subs = file ? readGz(file) : null;
  const cover = newestCover(covers, asOf), filings = subs ? listOf(subs) : [], items = new Map(filings.map((f) => [f.accn, f.items]));
  const receipts = subs ? receiptsOf(subs) ?? data.older[cik] ?? null : null;
  const events = cover?.asOf ? actionsAfter({ countDay: cover.asOf, asOf, covers, documents: (data.documents.get(cik) || []).map((d) => ({ ...d, items: items.get(d.accn) || d.items })), filings, older: olderCounts(data.stores.facts, cik, asOf), notCarriedOut: NOT_CARRIED_OUT.filter((e) => e.cik === cik) }) : [];
  const unread = cover?.asOf ? unreadFilings(cover, { cik, covers, filings: subs && filings, checked: data.checked, missing: data.missing, asOf }) : [];
  const input = { covers, tickers: data.tickers[cik] || [], prices: data.prices, receipts, unread, events, asOf }, first = officialMarketValue(input);
  const result = first.reason === 'other-classes-not-excluded' ? officialMarketValue({ ...input, sheets: balanceSheets(cik, covers.map((c) => c.accn), data.stores) }) : first;
  return { cik, name: subs?.name || null, listRead: !!subs, document: filings.find((f) => f.accn === result.accn)?.document || null, issueSigns: cover?.asOf ? issueSigns(filings, cover.asOf, asOf) : [], ...result };
}

/** The value for one listing: that of the firm, if the listing is one of the counted classes. */
function forListing(ticker, firm) {
  if (firm.value === null) return firm;
  return firm.classes.some((c) => c.symbols.includes(symbolKey(ticker))) ? firm : { ...firm, value: null, reason: 'listing-is-not-common-stock' };
}

function summarise(rows) {
  const filled = rows.filter((r) => r.value !== null), compared = filled.filter((r) => r.today > 0), firms = (list) => new Set(list.map((r) => r.cik || r.ticker)).size;
  const ages = filled.map((r) => r.ageDays).sort((a, b) => a - b), off = (r) => Math.abs(r.difference);
  const outside = compared.filter((r) => off(r) > OUTSIDE);
  return { listings: rows.length, firms: firms(rows), filled: filled.length, filledFirms: firms(filled), empty: rows.length - filled.length, emptyFirms: firms(rows.filter((r) => r.value === null)), reasons: count(rows.filter((r) => r.value === null), (r) => r.reason),
    compared: compared.length, notCompared: filled.length - compared.length, within: Object.fromEntries(STEPS.map((s) => [s, compared.filter((r) => off(r) <= s).length])), outside: outside.length, outsideCauses: count(outside, (r) => r.cause),
    ageDays: { min: ages[0] ?? null, median: quantile(ages, 0.5), p90: quantile(ages, 0.9), max: ages[ages.length - 1] ?? null }, byAge: [[0, 45], [46, 90], [91, 200], [201, 365], [366, 480]].map(([from, to]) => { const list = compared.filter((r) => r.ageDays >= from && r.ageDays <= to); return { from, to, compared: list.length, within1: list.filter((r) => off(r) <= 0.01).length, within5: list.filter((r) => off(r) <= 0.05).length }; }),
    byForm: Object.fromEntries(['10-K', '10-Q', '20-F', '40-F'].map((f) => { const list = compared.filter((r) => r.form.startsWith(f)); return [f, { compared: list.length, within1: list.filter((r) => off(r) <= 0.01).length, within5: list.filter((r) => off(r) <= 0.05).length }]; })) };
}

/**
 * The listing price of the snapshot takes the place of that of the day's price file, but only with a day of its own by the data day: a price
 * without a day proves nothing and must not push out a dated one (CVR Partners, NGL Energy, 2026-12-19). An older snapshot price gives way
 * only to another price: for a share that did not trade the file repeats the last close under a new day (Bio-Rad B, 40 days), so with the
 * same price the day of the snapshot counts.
 */
function takeSnapshotPrice(prices, ticker, snap, asOf) {
  const price = snap.price?.regularMarketPrice, day = (snap.marketCap?.regularMarketTime || '').slice(0, 10), key = symbolKey(ticker), known = prices.get(key);
  const same = known && Math.abs(known.price - price) <= 1e-4 * Math.abs(price);
  if (Number.isFinite(price) && (!known || (day && day <= asOf && (same || day >= (known.day || ''))))) prices.set(key, { price, currency: snap.price.currency || snap.meta.tradingCurrency, day, source: 'snapshot' });
}

function main(argv) {
  const opt = { out: 'outputs/sec-shares' }, names = { '--cache': 'cache', '--subs': 'subs', '--universe': 'universe', '--snapshots': 'snapshots', '--prices': 'prices', '--as-of': 'asOf', '--run-log': 'runLog', '--out': 'out', '--print': 'print', '--faces': 'faces', '--facts': 'facts' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  const lacking = ['cache', 'subs', 'universe', 'snapshots', 'prices', 'asOf'].filter((k) => !opt[k]);
  if (lacking.length) { console.error('missing arguments: ' + lacking.join(', ')); return 2; }
  if (fs.existsSync(path.join(opt.out, 'report.json'))) { console.error(opt.out + ' holds a finished run; name a new folder'); return 2; }
  const data = load(opt), universe = JSON.parse(fs.readFileSync(opt.universe, 'utf8')).rows.filter((r) => !r.t.includes('.')), vendor = new Map();
  for (const r of universe) {
    const file = [r.t, '_' + r.t].map((n) => path.join(opt.snapshots, n + '.json')).find((f) => fs.existsSync(f)), snap = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    if (!snap) continue;
    vendor.set(r.t, { today: snap.marketCap?.value ?? null, price: snap.price?.regularMarketPrice ?? null, shares: snap.meta.sharesOutstanding ?? null, impliedShares: snap.meta.impliedSharesOutstanding ?? null });
    takeSnapshotPrice(data.prices, r.t, snap, opt.asOf);
  }
  // Day and currency of the listing's own price from the price store: a class that no cover names has no other source for them.
  const quoteOf = (ticker, price) => { const known = data.prices.get(symbolKey(ticker)); return known?.day && Math.abs(known.price - price) <= 1e-4 * Math.abs(price) ? { currency: known.currency || null, day: known.day } : null; };
  const firms = new Map(), firm = (cik) => firms.get(cik) || firms.set(cik, firmValue(cik, data, opt.asOf)).get(cik);
  const rows = universe.map((r) => {
    const cik = data.byTicker.get(r.t) || null, v = vendor.get(r.t) || {}, official = cik ? forListing(r.t, firm(cik)) : { value: null, reason: 'no-cik', classes: [] };
    const row = { ticker: r.t, name: r.n, board: r.b || null, ...official, cik, ...v, quote: quoteOf(r.t, v.price), difference: null, cause: null, ...(r.start && { start: true }) };
    if (row.value !== null && v.today > 0) { row.difference = row.value / v.today - 1; if (Math.abs(row.difference) > OUTSIDE) row.cause = causeOf(row); }
    return row;
  });
  const board = rows.filter(inStartList), linked = board.filter((r) => r.cik), figure = (r) => r.value ?? r.estimate ?? null, below = rows.filter((r) => figure(r) !== null && figure(r) < FLOOR && r.today >= FLOOR), above = rows.filter((r) => figure(r) !== null && figure(r) >= FLOOR && Number.isFinite(r.today) && r.today < FLOOR);
  const brief = (r) => ({ ticker: r.ticker, name: r.name, board: r.board, official: Math.round(figure(r)), kind: r.value === null ? 'estimate, count too old' : 'value', today: r.today, difference: figure(r) / r.today - 1, cause: r.cause || (r.value === null ? causeOf(r) : 'within-5-percent'), asOf: r.asOf, form: r.form, issueSigns: r.issueSigns });
  const unlisted = [...new Map(linked.filter((r) => r.reason === 'class-not-listed' || r.reason === 'class-missing-on-cover').map((r) => [r.cik, r])).values()].map((r) => { const all = r.classes.reduce((s, c) => s + c.value, 0), off = r.classes.filter((c) => !c.symbols.length).reduce((s, c) => s + c.value, 0); return { ticker: r.ticker, name: r.name, today: r.today, share: r.reason === 'class-not-listed' ? off / all : null, allAtListedPrice: r.reason === 'class-not-listed' && r.today > 0 ? all * r.price / r.today - 1 : null, classes: r.unlisted || r.hidden }; }).sort((a, b) => b.today - a.today);
  const signs = (list) => ({ compared: list.length, outside: list.filter((r) => r.cause).length }), compared = linked.filter((r) => r.difference !== null), started = board.filter((r) => !r.board).length, report = { asOf: opt.asOf, ...(started && { startedListings: started }), board: summarise(linked), boardWithoutCik: board.filter((r) => !r.cik).map((r) => r.ticker), usListings: summarise(rows),
    unlistedClasses: { firms: unlisted.length, vendorValuesThemAtListedPrice: unlisted.filter((r) => r.allAtListedPrice !== null && Math.abs(r.allAtListedPrice) <= OUTSIDE).length, byShareOfCount: count(unlisted, (r) => (r.share === null ? 'not on cover' : r.share <= 0.001 ? 'up to 0.1 %' : r.share <= 0.01 ? 'up to 1 %' : r.share <= 0.05 ? 'up to 5 %' : r.share <= 0.2 ? 'up to 20 %' : 'above 20 %')), largest: unlisted.slice(0, 30) },
    actions: linked.filter((r) => /^corporate-action/.test(r.reason || '')).map((r) => ({ ticker: r.ticker, today: r.today, asOf: r.asOf, events: r.events })),
    outside: linked.filter((r) => r.cause).map((r) => ({ ...brief(r), counted: r.classes.reduce((s, c) => s + c.value, 0), vendorCount: Math.round(r.today / r.price), shares: r.shares, impliedShares: r.impliedShares, ageDays: r.ageDays, accn: r.accn })).sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference)),
    issueSigns: { with: signs(compared.filter((r) => r.issueSigns.length)), without: signs(compared.filter((r) => !r.issueSigns.length)) },
    floor: { limit: FLOOR, todayBelowInStore: rows.filter((r) => Number.isFinite(r.today) && r.today < FLOOR).length, todayUpTo1000: rows.filter((r) => r.today >= FLOOR && r.today < 1e9).length, notDecidable: rows.filter((r) => figure(r) === null).length, officialBelow: below.map(brief), officialAbove: above.map(brief) } };
  let skipped = [];
  if (opt.runLog) {
    const all = skippedInLog(fs.readFileSync(opt.runLog, 'utf8')), us = [...all].filter(([t]) => !t.includes('.'));
    skipped = us.map(([ticker, logged]) => { const cik = data.byTicker.get(ticker) || null; const f = cik ? forListing(ticker, firm(cik)) : { value: null, reason: 'no-cik', classes: [] }; return { ticker, logged, ...f, cik, price: data.prices.get(symbolKey(ticker)) || null }; });
    const filled = skipped.filter((r) => r.value !== null);
    report.skipped = { inLog: all.size, us: us.length, withSuffix: all.size - us.length, official: filled.length, empty: us.length - filled.length, reasons: count(skipped.filter((r) => r.value === null), (r) => r.reason),
      listNotRead: filled.filter((r) => !r.listRead).length, above: filled.filter((r) => r.value >= FLOOR).map((r) => ({ ticker: r.ticker, name: r.name, official: Math.round(r.value), logged: r.logged, asOf: r.asOf, form: r.form, accn: r.accn, listRead: r.listRead, classes: r.classes.map((c) => [c.class, c.value, c.symbols.join(), c.price]) })).sort((a, b) => b.official - a.official),
      agree: filled.filter((r) => r.logged > 0 && Math.abs(r.value - r.logged) <= 5.1e6 + 0.05 * r.logged).length };
  }
  const sample = drawSample(linked, data.covers), quote = (x) => (x === null || x === undefined ? '' : /[",\n]/.test(String(x)) ? '"' + String(x).replace(/"/g, '""') + '"' : String(x));
  const link = (r) => 'https://www.sec.gov/Archives/edgar/data/' + Number(r.cik) + '/' + r.accn.replace(/-/g, '') + '/' + (r.document || '');
  fs.mkdirSync(opt.out, { recursive: true });
  writeFileAtomic(path.join(opt.out, 'shares.ndjson.gz'), zlib.gzipSync([...firms.values()].map((f) => JSON.stringify(f)).join('\n') + '\n'));
  writeFileAtomic(path.join(opt.out, 'listings.json'), JSON.stringify(rows) + '\n');
  writeFileAtomic(path.join(opt.out, 'skipped.json'), JSON.stringify(skipped) + '\n');
  writeFileAtomic(path.join(opt.out, 'sample.csv'), ['group,ticker,name,form,filed,asOf,class,count,symbols,result,document', ...sample.flatMap((r) => (r.classes.length ? r.classes : [{ class: '', value: null, symbols: [] }]).map((c) => [r.group, r.ticker, r.name, r.form, r.filed, c.asOf || r.asOf, c.class, c.value, c.symbols.join(' '), r.reason || 'value', link(r)].map(quote).join(',')))].join('\n') + '\n');
  writeFileAtomic(path.join(opt.out, 'report.json'), JSON.stringify(report, null, 1) + '\n'); // last: it says that the others are whole
  console.log(JSON.stringify({ board: { listings: report.board.listings, filled: report.board.filled, empty: report.board.empty, within: report.board.within, outside: report.board.outsideCauses, reasons: report.board.reasons }, floor: [report.floor.officialBelow.length, report.floor.officialAbove.length], skipped: report.skipped && { us: report.skipped.us, official: report.skipped.official, above: report.skipped.above.length } }, null, 1));
  return 0;
}

if (require.main === module) { try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { main, load, firmValue, unreadFilings, balanceSheets, skippedInLog, causeOf, issueSigns, drawSample, takeSnapshotPrice };
