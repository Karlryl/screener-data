'use strict';
/**
 * lib/sec-official-shares.js: market value from the share counts of the filings' cover pages (W17 step 5b, shadow).
 *
 * Input are rows as in the SEC "Financial Statement and Notes" data sets, which keep the share class of every count; companyfacts
 * drops it. The count of the newest cover page is taken as printed there, per class, and each class is valued at the price of
 * its own listing. What the filings do not prove stays empty with a reason. No vendor count and no weighted average enters.
 */
const DAY = 86400000;
const NONE = '0x00000000';
const COUNT = 'EntityCommonStockSharesOutstanding', BALANCE = 'CommonStockSharesOutstanding', RATIO = 'StockholdersEquityNoteStockSplitConversionRatio1';
const MAX_AGE = 200;                               // a 10-Q filer owes a new cover page about every 135 days; older counts are shown as an estimate only
const NOT_COMMON = /Preferred|Preference|Warrant/i;
const SHELL = 1000;                                // at or below this many shares the registrant is a subsidiary or a shell before a merger (PBT Land: 100)
const MAX_PRICE_AGE = 5;                           // calendar days, a long weekend
// Cover count against the balance sheet of the same filing. Above: shares held by an own subsidiary (PG&E 1.22) or a wrong scale. Far
// below is normal for filers that tag issued shares there (treasury stock), so only a wrong scale counts.
const ABOVE = 1.15, BELOW = 0.1;
const iso = (s) => (/^\d{8}$/.test(s) ? s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6) : s);
const shift = (day, days) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10);
const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

/**
 * A trading symbol reduced to letters and digits, because filings write BRK.A, vendors BRK-A and some filers BFA for BF-A.
 * @param {string} symbol Symbol as printed.
 * @returns {string} Comparable key, empty for "N/A" and the like.
 */
function symbolKey(symbol) {
  const key = String(symbol || '').toUpperCase().replace(/\(.*?\)|^(NYSE|NASDAQ)\s*:/g, '').replace(/[^A-Z0-9]/g, '');
  return /^(NA|NONE|NOTAPPLICABLE|)$/.test(key) ? '' : key;
}

/**
 * What kind of security a registered title names; the first telling word decides ("Warrants to purchase common stock" is a warrant).
 * @param {string} title Title of the class as printed on the cover page.
 * @returns {('common'|'adr'|'preferred'|'other'|'unknown')} Kind; unknown when no telling word occurs.
 */
function titleKind(title) {
  const text = String(title || '').toLowerCase().replace(/\s+/g, ' ');
  if (!text.trim()) return 'unknown';
  if (/american deposit[ao]ry|\badss?\b|\badrs?\b|global deposit[ao]ry/.test(text)) return 'adr';
  if (/deposit[ao]ry/.test(text)) return /prefer/.test(text) ? 'preferred' : /limited partner/.test(text) ? 'common' : /ordinary|common/.test(text) ? 'adr' : 'preferred';
  // Units of the partnership below a listed parent: the cover counts only the listed series, not the parent's own units. Corporate and
  // tangible equity units are a purchase contract with a note.
  if (/operating partnership unit|corporate units?|equity units?/.test(text)) return 'other';
  const words = [['preferred', /prefer|preference/], ['other', /\bnotes?\b|debenture|\bbonds?\b|warrant|\brights?\b|senior|subordinated (?:notes|deb)|units?,? (?:each )?(?:consisting|comprised|composed)|trust units? each|\bcvr\b|contingent value/],
    ['common', /common|ordinary|capital stock|subordinate|voting share|registry share|registered share|beneficial|limited partner|\bshares?\b|\bstock\b|\bunits?\b/]];
  const hits = words.map(([kind, re]) => [kind, text.search(re)]).filter(([, at]) => at >= 0).sort((a, b) => a[1] - b[1]);
  return hits.length ? hits[0][0] : 'unknown';
}

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, sixteen: 16, twenty: 20, 'twenty-five': 25, thirty: 30, forty: 40, fifty: 50, sixty: 60, eighty: 80, hundred: 100, 'one hundred': 100, 'one-half': 0.5, 'one half': 0.5, 'one-third': 1 / 3, 'one-fourth': 0.25, 'one-quarter': 0.25, 'one-fifth': 0.2, 'one-tenth': 0.1 };
/**
 * Ordinary shares per receipt as printed in the title. A later change of the ratio is not visible there, so this is a candidate only.
 * @param {string} title Title of the receipts on the cover page.
 * @returns {number|null} Ratio, null when the title does not state exactly one.
 */
function adrRatio(title) {
  const m = /represent(?:ing|s)\s+(?:the right to receive\s+)?(?:an?\s+)?([a-z-]+(?: (?:half|hundred))?|\d+(?:\.\d+)?(?:\/\d+)?)\s*(?:\(\s*([\d./]+)\s*\))?\s*(?:of (?:one|an?)\s*(?:\(1\)\s*)?)?(?:[\w-]+\s+){0,4}?(?:shares?|stock)/i.exec(String(title || ''));
  if (!m) return null;
  const read = (s) => { if (/^\d+\/\d+$/.test(s)) { const [a, b] = s.split('/'); return a / b; } return /^\d+(\.\d+)?$/.test(s) ? Number(s) : WORDS[s.toLowerCase()] ?? null; };
  const word = read(m[1]), digits = m[2] ? read(m[2]) : null;
  if (word && digits && Math.abs(word - digits) > 0.001) return null;
  return word || digits || null;
}

/** Class letter of an XBRL member or a title: CommonClassA, "Class A Common Stock", "Series C ... Common". */
function classLetter(text) {
  const m = /(?:Common|Capital)?(?:Class|Series)\s?([A-Z])(?:\b|(?=[A-Z;]|$))/.exec(String(text || '')) || /\b(?:class|series)\s+([a-z])\b/i.exec(String(text || ''));
  return m ? m[1].toUpperCase() : null;
}

/**
 * Cover pages of one bulk month (or one instance read into the same shape), by CIK.
 * @param {{sub: object[], num: object[], txt: object[], dim: object[]}} month Rows of the tables as strings.
 * @returns {Map<string, object[]>} CIK (ten digits) to its cover pages: accn, form, filed, counts, securities, balance, splits.
 */
function coversOf({ sub, num, txt, dim }) {
  const segments = new Map(dim.map((r) => [r.dimhash, r.segments])), covers = new Map(), out = new Map();
  const at = (r) => (r.dimh === NONE ? '' : segments.get(r.dimh) ?? null);
  for (const s of sub) {
    const cover = { cik: String(s.cik).padStart(10, '0'), accn: s.adsh, form: s.form, filed: iso(s.filed), period: iso(s.period || ''), instance: s.instance, coRegistrants: (s.aciks || '').split(' ').filter(Boolean).map((c) => c.padStart(10, '0')),
      counts: [], legalEntityCounts: 0, securities: [], balance: [], splits: [], splitText: [] };
    covers.set(s.adsh, cover);
    (out.get(cover.cik) || out.set(cover.cik, []).get(cover.cik)).push(cover);
  }
  const listed = new Map();
  for (const r of num) {
    const cover = covers.get(r.adsh), where = at(r);
    if (!cover || where === null || r.value === '') continue;
    // The bulk file rounds every date to a month end; datp says by how many days, so the printed date can be restored.
    const day = shift(iso(r.ddate), -Number(r.datp || 0)), value = Number(r.value);
    if (!Number.isFinite(value)) continue;
    if (r.tag === COUNT) { if (r.coreg || /LegalEntity=/.test(where)) cover.legalEntityCounts++; else if (/^shares$/i.test(r.uom)) cover.counts.push({ class: where, value, asOf: day, decimals: r.dcml === '' || r.dcml == null || Number(r.dcml) === -32768 ? null : Number(r.dcml) }); }
    else if (r.tag === BALANCE) { if (!r.coreg) cover.balance.push({ class: where, value, day }); }
    else if (r.tag === RATIO) cover.splits.push({ where, value, day });
  }
  for (const r of txt) {
    const cover = covers.get(r.adsh), where = at(r);
    if (!cover || where === null) continue;
    if (/StockSplit$/.test(r.tag)) { cover.splitText.push(r.value.slice(0, 300)); continue; }
    if (r.coreg) continue;
    const key = r.adsh + '|' + where, row = listed.get(key) || { class: where, symbols: [], title: null, exchanges: [] };
    if (!listed.has(key)) { listed.set(key, row); cover.securities.push(row); }
    if (r.tag === 'TradingSymbol') row.symbols.push(...r.value.split(/\s*(?:,|;|\band\b)\s*/).map(symbolKey).filter(Boolean));
    else if (/Title$/.test(r.tag)) row.title = row.title || r.value; else if (r.tag === 'SecurityExchangeName') row.exchanges.push(r.value);
  }
  return out;
}

const attr = (tag, name) => { const m = new RegExp('\\s' + name + '\\s*=\\s*["\']([^"\']*)["\']').exec(tag); return m ? m[1] : null; };
const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&(?:nbsp|amp|lt|gt|quot|apos);/g, (e) => ({ '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" })[e]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const WANTED = new RegExp('<([\\w.-]+):(' + [COUNT, BALANCE, RATIO, 'TradingSymbol', 'Security12bTitle', 'Security12gTitle', 'SecurityExchangeName', 'NoTradingSymbolFlag', 'StockholdersEquityReverseStockSplit', 'StockholdersEquityNoteStockSplit'].join('|') + ')(\\s[^>]*)>([\\s\\S]*?)</\\1:\\2>', 'g');

/**
 * The same rows from the XBRL instance of one filing, for reports newer than the last bulk month.
 * @param {string} xml Instance document. @param {{cik: string, accn: string, form: string, filed: string, period: string, name: string}} filing Its filing.
 * @returns {{sub: object[], num: object[], txt: object[], dim: object[]}} Rows as in the bulk tables; dates are exact, so datp is 0.
 */
function coverRowsFromInstance(xml, { cik, accn, form, filed, period, name }) {
  if (typeof xml !== 'string' || !/<(?:[\w.-]+:)?xbrl[\s>]/.test(xml)) throw new Error('[sec-shares] no XBRL instance: ' + accn);
  const contexts = new Map(), out = { sub: [{ adsh: accn, cik: String(Number(cik)), name: name || '', form, period: period || '', filed, instance: '', nciks: '', aciks: '' }], num: [], txt: [], dim: [] };
  const local = (q) => q.trim().replace(/^[\w.-]+:/, '').replace(/(Member|Axis)$/, '').replace(/^Statement(?=ClassOfStock$|Scenario$|EquityComponents$)/, '');
  for (const m of xml.matchAll(/<((?:[\w.-]+:)?context)(\s[^>]*)>([\s\S]*?)<\/\1>/g)) {
    const dims = [...m[3].matchAll(/<(?:[\w.-]+:)?explicitMember\s([^>]*)>([^<]*)</g)].map((d) => [local(attr(' ' + d[1], 'dimension') || ''), local(d[2])]);
    if (/typedMember/.test(m[3])) dims.push(['typed', m[3].replace(/<[^>]+>|\s+/g, '').slice(0, 60)]);
    const day = /<(?:[\w.-]+:)?(?:instant|endDate)>\s*(\d{4}-\d{2}-\d{2})/.exec(m[3]);
    if (day) contexts.set(attr(m[2], 'id'), { day: day[1], legal: dims.some(([a]) => a === 'LegalEntity'), segments: dims.sort((a, b) => a[0].localeCompare(b[0])).map(([a, b]) => a + '=' + b + ';').join('') });
  }
  const known = new Set();
  for (const m of xml.matchAll(WANTED)) {
    const context = contexts.get(attr(m[3], 'contextRef'));
    if (!context || /xsi:nil\s*=\s*["']true/.test(m[3])) continue;
    const dimh = context.segments || NONE, row = { adsh: accn, tag: m[2], ddate: context.day, datp: '0', dimh, coreg: context.legal ? 'x' : '', value: plain(m[4]) };
    if (dimh !== NONE && !known.has(dimh)) { known.add(dimh); out.dim.push({ dimhash: dimh, segments: dimh, segt: '0' }); }
    if ([COUNT, BALANCE, RATIO].includes(m[2])) out.num.push({ ...row, uom: m[2] === RATIO ? 'pure' : 'shares', dcml: attr(m[3], 'decimals') }); else out.txt.push(row);
  }
  return out;
}

/**
 * The cover page that counts on the data day: the newest printed count, and among equal dates the filing filed last, so an
 * amendment beats its original while a late 10-K/A does not beat a newer 10-Q.
 * @param {object[]} covers Cover pages of one firm. @param {string} asOf Data day (YYYY-MM-DD).
 * @returns {object|null} The cover page with its `asOf`, null when none carries a count.
 */
function newestCover(covers, asOf) {
  const dated = (covers || []).filter((c) => c.filed <= asOf).map((c) => ({ ...c, asOf: c.counts.map((x) => x.asOf).filter((d) => d <= c.filed).sort().pop() || null }));
  const usable = dated.filter((c) => c.asOf).sort((a, b) => b.asOf.localeCompare(a.asOf) || b.filed.localeCompare(a.filed) || b.accn.localeCompare(a.accn));
  const best = usable[0] || null, last = dated.sort((a, b) => b.filed.localeCompare(a.filed))[0];
  // A newer full report whose cover carries no readable count must not be skipped in silence.
  if (best && last && !last.asOf && last.filed > best.filed && !/\/A$/.test(last.form)) return { ...last, asOf: null };
  return best || last || null;
}

const empty = (reason, extra = {}) => ({ value: null, reason, ...extra });

/** The classes of a cover page with one count each, or a reason why the counts cannot be read. */
function countedClasses(cover) {
  if (!cover.asOf) return empty(cover.legalEntityCounts ? 'count-only-by-legal-entity' : 'no-count-on-cover');
  const byClass = new Map();
  for (const c of cover.counts) {
    if (c.asOf > cover.filed) return empty('count-dated-after-filing');
    const seen = byClass.get(c.class);
    if (!seen || c.asOf > seen.asOf) byClass.set(c.class, { ...c }); else if (c.asOf === seen.asOf && c.value !== seen.value) return empty('contradicting-counts');
  }
  let classes = [...byClass.values()];
  const total = byClass.get('');
  if (total && classes.length > 1) {
    const parts = classes.filter((c) => c.class !== ''), sum = parts.reduce((s, c) => s + c.value, 0);
    if (Math.abs(sum - total.value) > 0.001 * total.value) return empty('count-with-and-without-class');
    classes = parts;
  }
  if (classes.some((c) => c.value < 0)) return empty('negative-count');
  classes = classes.filter((c) => c.value > 0);
  if (!classes.length) return empty('count-is-zero');
  // Preferred shares and warrants stand on some covers beside the common stock; they are not part of its market value.
  const notCommon = classes.filter((c) => NOT_COMMON.test(c.class));
  classes = classes.filter((c) => !NOT_COMMON.test(c.class));
  if (!classes.length) return empty('no-common-class-on-cover');
  const oldest = classes.map((c) => c.asOf).sort()[0];
  return days(oldest, cover.asOf) > 45 ? empty('counts-of-different-days') : { classes, notCommon };
}

/** Whether the cover count cannot be squared with the balance sheet of the same filing. */
function scaleConflict(cover, classes) {
  const newest = cover.balance.map((b) => b.day).sort().pop();
  if (!newest) return null;
  const rows = cover.balance.filter((b) => b.day === newest), total = rows.find((b) => b.class === ''), sum = classes.reduce((s, c) => s + c.value, 0);
  const pairs = classes.map((c) => [c.value, rows.find((b) => b.class === c.class && c.class !== '')?.value]).filter(([a, b]) => b && Math.max(a, b) > 0.05 * sum);
  if (total && classes.length === 1) pairs.push([sum, total.value]);
  const far = pairs.filter(([a, b]) => b > 0 && (a / b > ABOVE || a / b < BELOW));
  return far.length ? { cover: far[0][0], balanceSheet: far[0][1], day: newest } : null;
}

/**
 * A share class that the balance sheet counts and the cover page does not. Some filers tag only the listed class on the cover
 * (Mobileye: 252 million class A, 598 million class B held by Intel are not tagged there).
 */
function hiddenClasses(cover, classes) {
  const newest = cover.balance.map((b) => b.day).sort().pop(), rows = cover.balance.filter((b) => b.day === newest && b.value > 0 && /^ClassOfStock=[^;]+;$/.test(b.class) && !/Prefer|Treasury|Equivalent|Redemption/i.test(b.class));
  if (classes.length === 1 && classes[0].class === '') return new Set(rows.map((b) => b.class)).size > 1 ? rows.map((b) => b.class) : [];
  const letters = new Set(classes.map((c) => classLetter(c.class)));
  if (letters.has(null)) return [];
  return rows.filter((b) => classLetter(b.class) && !letters.has(classLetter(b.class))).map((b) => b.class);
}

/** Gives each counted class its listing from the same cover page. A class without one keeps `symbols: []`. */
function linkListings(cover, classes) {
  const equity = cover.securities.filter((s) => s.symbols.length && ['common', 'unknown'].includes(titleKind(s.title)) && !/Notes?Due|Debt|Senior/i.test(s.class) && !NOT_COMMON.test(s.class));
  const distinct = [...new Set(equity.flatMap((s) => s.symbols))];
  return classes.map((c) => {
    let hits = equity.filter((s) => s.class === c.class && c.class !== ''), proof = 'same-class-member';
    if (!hits.length && classes.length === 1 && distinct.length === 1) { hits = equity; proof = 'only-class-and-only-listing'; }
    if (!hits.length) {
      const letter = classLetter(c.class), same = letter ? equity.filter((s) => (classLetter(s.title) || classLetter(s.class)) === letter) : [];
      if (letter && classes.filter((x) => classLetter(x.class) === letter).length === 1 && new Set(same.flatMap((s) => s.symbols)).size === 1) { hits = same; proof = 'class-letter-in-title'; }
    }
    // "Common Stock" on the one side and CommonStock or CommonClassUndefined on the other, beside a lettered class.
    if (!hits.length && !classLetter(c.class) && distinct.length === 1 && classes.filter((x) => !classLetter(x.class)).length === 1 && equity.every((s) => titleKind(s.title) === 'common' && !classLetter(s.title) && !classLetter(s.class))) { hits = equity; proof = 'only-class-without-letter'; }
    const symbols = [...new Set(hits.flatMap((s) => s.symbols))];
    return { ...c, symbols, title: hits[0]?.title || null, ...(symbols.length && { listingProof: proof }) };
  });
}

/** How far the first price after a split may lie from the last one before it divided by the ratio; a price the vendor has not adjusted is off by the whole ratio. */
const DROP_TOLERANCE = 0.4;
const FIRST_DAYS = 10; // trading days from the split on in which a price still tells of the split and not of the market; a holiday counts as one

/**
 * Whether the price fell with a split. The price of today is no measure, it moves on; only one from the first days of split-adjusted trading is.
 * @param {{factor: number, priceFrom: string}} split Result of settledSplit. @param {{before: (object|null), first: (object|null)}|null} prices The last price { price, day } before
 *   `priceFrom` and the first one from that day on. @param {{price: number, day: string}} used The price in use, taken where no first price of those days is at hand.
 * @returns {{state: ('fell'|'did-not-fall'|'not-possible'), lacks?: string, before?: object, first?: object, ofExpected?: number}} not-possible leaves the point open and says which
 *   price is lacking; ofExpected is the first price times the ratio over the price before.
 */
function priceFall({ factor, priceFrom }, prices, used) {
  const before = prices?.before?.day < priceFrom ? prices.before : null;
  if (!before) return { state: 'not-possible', lacks: 'price-before-the-split' };
  let last = Date.parse(priceFrom);
  for (let n = 1; n < FIRST_DAYS;) { last += 86400000; if (new Date(last).getUTCDay() % 6) n++; }
  const first = [prices.first, used].find((p) => p && p.day >= priceFrom && Date.parse(p.day) <= last);
  if (!first) return { state: 'not-possible', lacks: 'price-of-the-first-days', before };
  const ofExpected = first.price * factor / before.price;
  return { state: Math.abs(ofExpected - 1) <= DROP_TOLERANCE ? 'fell' : 'did-not-fall', before, first: { price: first.price, day: first.day }, ofExpected };
}

/**
 * Market value of one firm on the data day.
 * @param {{covers: object[], tickers: string[], prices: Map<string, {price: number, currency: string, day: string}>, receipts?: (boolean|null), events?: object[], split?: (object|null), splitPrices?: (object|null), asOf: string}} input
 *   covers: cover pages of the CIK; tickers: every ticker SEC lists for it; prices: by symbolKey; receipts: whether the filer ever
 *   registered depositary receipts (form F-6), null when its filing list does not reach back; events: corporate actions after the
 *   count, as { kind, day, accn }, each of which empties the value unless marked `included`; split: result of settledSplit
 *   (lib/sec-share-events.js). It answers the split events of a firm with one class: the count is multiplied by the ratio, the printed one
 *   stays in `split.countBefore`, and the price must be of `split.priceFrom` or later;
 *   splitPrices: { before, first }, the last price { price, day } before that day and the first one from it on, as noted then (see priceFall).
 * @returns {object} { value, reason, currency, classes, asOf, unverifiedSince, ageDays, priceDay, accn, form, filed }. A value does
 *   not contain issues, conversions and buybacks after `unverifiedSince`. With a count older than 200 days the value stays empty and
 *   the same sum stands in `estimate`.
 */
function officialMarketValue({ covers, tickers, prices, receipts = false, events = [], split = null, splitPrices = null, asOf }) {
  const cover = newestCover(covers, asOf);
  if (!cover) return empty('no-periodic-report');
  const base = { accn: cover.accn, form: cover.form, filed: cover.filed, asOf: cover.asOf, unverifiedSince: cover.asOf, ageDays: cover.asOf ? days(cover.asOf, asOf) : null, classes: [] };
  const counted = countedClasses(cover);
  if (counted.reason) return empty(counted.reason, base);
  const classes = base.classes = linkListings(cover, counted.classes);
  if (counted.notCommon.length) base.notCommon = counted.notCommon;
  const adr = cover.securities.filter((s) => titleKind(s.title) === 'adr');
  if (adr.length) return empty('receipts-ratio-not-proven', { ...base, adrRatioPrinted: [...new Set(adr.map((s) => adrRatio(s.title)))].length === 1 ? adrRatio(adr[0].title) : null });
  // Some filers print their ordinary shares beside the symbol of the receipts (Himax, IRSA); the registration of receipts shows it.
  if (receipts === true) return empty('receipts-registered', base);
  if (receipts === null && /^(20-F|40-F)/.test(cover.form)) return empty('receipts-not-excluded', base);
  if (classes.reduce((s, c) => s + c.value, 0) <= SHELL) return empty('count-of-a-shell', base);
  const own = [...new Set(tickers.map(symbolKey))], symbolsOf = (common) => new Set(cover.securities.filter((s) => ['common', 'unknown'].includes(titleKind(s.title)) === common).flatMap((s) => s.symbols));
  // Microsoft prints the symbol of its stock beside its notes too.
  const forCommon = symbolsOf(true), elsewhere = symbolsOf(false);
  if (own.every((t) => elsewhere.has(t) && !forCommon.has(t))) return empty('listing-is-not-common-stock', base);
  const hidden = hiddenClasses(cover, classes);
  if (hidden.length) return empty('class-missing-on-cover', { ...base, hidden });
  // Firms registered under 12(g) print no symbol, and a symbol can change after the filing: SEC's ticker list then names the listing.
  if (classes.length === 1 && own.length === 1 && classes[0].symbols[0] !== own[0] && classes[0].symbols.length <= 1) Object.assign(classes[0], { symbols: own, listingProof: 'sec-ticker-list', ...(classes[0].symbols.length && { symbolOnCover: classes[0].symbols[0] }) });
  const unlettered = classes.length === 1 && !classLetter(classes[0].class) && classLetter(classes[0].title);
  // Inter & Co tags only its class B, under a neutral name, beside the listing of class A.
  if (unlettered) return empty('other-classes-not-excluded', base);
  const conflict = scaleConflict(cover, classes);
  if (conflict) return empty('count-contradicts-balance-sheet', { ...base, conflict });
  const settled = classes.length === 1 ? split : null, open = events.filter((e) => !e.included && !(settled && /^split-/.test(e.kind)));
  if (open.length) return empty('corporate-action-after-count:' + open[0].kind, { ...base, events: open });
  for (const c of classes) {
    const quotes = c.symbols.map((s) => prices.get(s)).filter(Boolean);
    c.price = quotes[0]?.price ?? null; c.currency = quotes[0]?.currency ?? null; c.priceDay = quotes[0]?.day ?? null;
  }
  const unlisted = classes.filter((c) => !c.symbols.length);
  if (unlisted.length) return empty(unlisted.length === classes.length ? 'listing-of-class-unclear' : 'class-not-listed', { ...base, unlisted: unlisted.map((c) => c.class) });
  if (classes.some((c) => !Number.isFinite(c.price) || c.price <= 0)) return empty('no-price-for-a-class', base);
  if (classes.some((c) => c.currency !== 'USD')) return empty('price-not-in-usd', base);
  if (classes.some((c) => !c.priceDay || c.priceDay > asOf || days(c.priceDay, asOf) > MAX_PRICE_AGE)) return empty('price-too-old', base);
  if (settled) {
    const priceCheck = priceFall(settled, splitPrices, { price: classes[0].price, day: classes[0].priceDay });
    if (!(classes[0].priceDay >= settled.priceFrom)) return empty(classes[0].priceDay < settled.effective ? 'price-from-before-the-split' : 'price-before-split-adjusted-trading', { ...base, split: settled });
    if (priceCheck.state === 'did-not-fall') return empty('price-did-not-fall-with-the-split', { ...base, split: { ...settled, priceCheck } });
    Object.assign(classes[0], { value: classes[0].value * settled.factor, split: { ...settled, countBefore: classes[0].value, priceCheck } });
  }
  const value = classes.reduce((s, c) => s + c.value * c.price, 0), more = { ...base, currency: 'USD', priceDay: classes.map((c) => c.priceDay).sort()[0] };
  return base.ageDays > MAX_AGE ? empty('count-too-old', { ...more, estimate: value }) : { ...more, value, reason: null };
}

module.exports = { symbolKey, titleKind, adrRatio, coversOf, coverRowsFromInstance, newestCover, officialMarketValue };
