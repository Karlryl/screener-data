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

/** Class letter of an XBRL member or a title: CommonClassA, "Class A Common Stock", "Series C ... Common". @param {?string} text Member or title. @returns {?string} The letter. */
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

/** The classes of a cover page with one count each, or a reason why the counts cannot be read. `unsettled`: the sum is open, the classes are kept for a lower bound of the listed one. */
function countedClasses(cover) {
  if (!cover.asOf) return empty(cover.legalEntityCounts ? 'count-only-by-legal-entity' : 'no-count-on-cover');
  const byClass = new Map();
  let cut = false;
  for (const { class: where, ...rest } of cover.counts) {
    // The same count can stand under a second axis that only says "common stock". Any other second axis cuts the class in a way nobody here knows.
    const c = { ...rest, class: where.replace(/^(ClassOfStock=[^;]+;)EquityComponents=CommonStock;$/, '$1') };
    if (/;./.test(c.class)) cut = true;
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
  const names = classes.map((c) => classKey(c.class)).filter(Boolean);
  const oldest = classes.map((c) => c.asOf).sort()[0];
  if (cut || new Set(names).size < names.length) return { classes, notCommon, unsettled: cut ? 'count-with-a-second-axis' : 'class-counted-under-two-names' };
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
  const newest = cover.balance.map((b) => b.day).sort().pop(), rows = cover.balance.filter((b) => b.day === newest && b.value > 0 && /(?:^|;)ClassOfStock=/.test(b.class) && !/LegalEntity=|Prefer|Treasury|Equivalent|Redemption/i.test(b.class));
  if (classes.length === 1 && classes[0].class === '') return new Set(rows.map((b) => classKey(b.class))).size > 1 ? rows.map((b) => b.class) : [];
  const letters = new Set(classes.map((c) => classLetter(c.class)));
  if (letters.has(null)) return [];
  return rows.filter((b) => classLetter(b.class) && !letters.has(classLetter(b.class))).map((b) => b.class);
}

/** Whether a counted class and a listing name different letters: class B is not class A, however few of each there are. */
const otherLetter = (counted, listing) => { const a = classLetter(counted.class), b = classLetter(listing.title) || classLetter(listing.class); return !!a && !!b && a !== b; };
/** Units of a partnership among the counted classes; a listing titled as shares is never theirs (Restaurant Brands). */
const isUnits = (c) => /Units?(?=[;A-Z]|$)/.test(c.class);

/** Gives each counted class its listing from the same cover page. A class without one keeps `symbols: []`. */
function linkListings(cover, classes) {
  const equity = cover.securities.filter((s) => s.symbols.length && ['common', 'unknown'].includes(titleKind(s.title)) && !/Notes?Due|Debt|Senior/i.test(s.class) && !NOT_COMMON.test(s.class));
  const distinct = [...new Set(equity.flatMap((s) => s.symbols))];
  // A title without a symbol counts here too: it names a second class all the same.
  const titles = new Set(cover.securities.filter((s) => ['common', 'unknown'].includes(titleKind(s.title)) && !/Notes?Due|Debt|Senior/i.test(s.class) && !NOT_COMMON.test(s.class)).map((s) => String(s.title || '').toLowerCase().replace(/\W+/g, ' ').trim()));
  return classes.map((c) => {
    let hits = equity.filter((s) => s.class === c.class && c.class !== ''), proof = 'same-class-member';
    if (!hits.length && classes.length === 1 && distinct.length === 1 && !equity.some((s) => otherLetter(c, s))) { hits = equity; proof = 'only-class-and-only-listing'; }
    if (!hits.length) {
      const letter = classLetter(c.class), same = letter ? equity.filter((s) => (classLetter(s.title) || classLetter(s.class)) === letter) : [];
      if (letter && classes.filter((x) => classLetter(x.class) === letter).length === 1 && new Set(same.flatMap((s) => s.symbols)).size === 1) { hits = same; proof = 'class-letter-in-title'; }
    }
    // "Common Stock" on the one side and CommonStock or CommonClassUndefined on the other, beside a lettered class.
    if (!hits.length && !classLetter(c.class) && distinct.length === 1 && classes.filter((x) => !classLetter(x.class)).length === 1 && equity.every((s) => titleKind(s.title) === 'common' && !classLetter(s.title) && !classLetter(s.class))) { hits = equity; proof = 'only-class-without-letter'; }
    // Restaurant Brands tags its common shares as class A beside the exchangeable units and lists "Common Shares".
    const shareTitle = equity.length > 0 && equity.every((s) => /shares?|stock/i.test(s.title || '') && !/units?/i.test(s.title || ''));
    if (shareTitle && classes.some(isUnits) && !classes.every(isUnits)) {
      if (isUnits(c)) hits = [];
      else if (!hits.length && distinct.length === 1 && classes.filter((x) => !isUnits(x)).length === 1) { hits = equity; proof = 'only-share-class-beside-units'; }
    }
    const symbols = [...new Set(hits.flatMap((s) => s.symbols))];
    return { ...c, symbols, title: hits[0]?.title || null, ...(symbols.length ? { listingProof: proof, ...(titles.size === 1 && { onlyTitle: true }) } : equity.length > 0 && equity.every((s) => otherLetter(c, s)) && { otherClassListed: true }) };
  });
}

/** Classes a printed line names: "Class A and B common stock" gives A and B, "Class A-1" gives A1; a series is kept apart from a class. @param {?string} text Printed line. @returns {Set<string>} The classes. */
function classesNamed(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(/\b([Cc]lass(?:es)?|CLASS|[Ss]eries|SERIES)\s?([A-Z](?:-?\d)?)\b((?:\s?(?:,|and|or|&)\s?[A-Z](?:-?\d)?\b)*)/g)) for (const k of [m[2], ...(m[3].match(/\b[A-Z](?:-?\d)?\b/g) || [])]) out.add((/^s/i.test(m[1]) ? 'Series ' : '') + k.replace('-', ''));
  return out;
}

/** The common class a tagged row belongs to: its letter, else the name of the member; null without a class and for preferred or treasury stock. */
function classKey(segments) {
  const member = /(?:^|;)(?:ClassOfStock|ClassesOfShareCapital|ClassesOfOrdinaryShares)=([^;]+)/.exec(segments)?.[1];
  if (!member || NOT_COMMON.test(member) || /Treasury/i.test(member)) return null;
  return /^(?:Common|Capital)?Class([A-Z]\d?)(?:(?:Non)?(?:Common|Convertible|Ordinary|Capital|Voting|Shares?|Stock)|$)/.exec(member)?.[1] || member;
}

/** What one filing says about the listed class: whether its share count fits the cover (null: no such row), and the classes it counts as zero. */
function balanceOfClass(cover, letter, counts) {
  const plainRow = (b) => /^(?:ClassOfStock=[^;]+;)?(?:EquityComponents=CommonStock;)?$/.test(b.class), own = (b) => classKey(b.class) === letter;
  const rows = cover.balance.filter((b) => plainRow(b) && b.value > 0 && (own(b) || !/ClassOfStock/.test(b.class))), day = rows.map((b) => b.day).sort().pop() || null, last = rows.filter((b) => b.day === day);
  const gap = (b) => Math.min(...counts.map((n) => Math.max(n / b.value, b.value / n))), near = last.filter((b) => gap(b) <= ABOVE).sort((x, y) => gap(x) - gap(y));
  // The statement of equity often counts issued shares, so its rows can confirm the cover but not contradict it.
  const fits = near.length ? true : last.some((b) => !/EquityComponents/.test(b.class)) ? false : null;
  const zero = cover.balance.filter((b) => plainRow(b) && b.day === day && b.value === 0).map((b) => classKey(b.class)).filter((k) => k && k !== letter && /^[A-Z]\d?$/.test(k));
  return { day, fits, count: (near.find(own) || near[0])?.value ?? null, ownRow: near.some(own), zero: [...new Set(zero)] };
}

/**
 * The classes a printed balance sheet names. A single line of common stock is all there is: Regulation S-X 5-02 asks for a line per class.
 * Rows of a partnership's capital are no such line (Plains GP prints only its class A there; classes B and C stand in the notes). The
 * data sets drop the figures of a row that belongs to a class, and then several classes can share one label.
 */
function classesOnSheet(rows) {
  const common = rows.filter((r) => /:CommonStockValue(?:Outstanding)?$/.test(r.concept)), named = new Set(rows.filter((r) => !/prefer/i.test(r.label)).flatMap((r) => [...classesNamed(r.label)]));
  const single = common.length === 1 && Object.keys(common[0].values || {}).length > 0;
  return { named, single, inLine: single ? classesNamed(common[0].label) : new Set() };
}

/**
 * Proof that the class of the listing is the only common class outstanding, for a cover page with one count without a class beside a
 * title that names one. Either the filing counts another class as zero beside the listed one, or its printed balance sheet has one line of
 * common stock and names the listed class there; in both cases the share count has to fit the cover of the same filing. That only
 * the listed class is tagged proves nothing: Sonic Automotive tags 19.6 million class A and leaves out 12.0 million class B.
 * The newest annual report answers when the quarterly report is silent, not when it contradicts.
 */
function onlyClass(cover, counted, covers, sheets, asOf) {
  const [letter, ...more] = classesNamed(counted.title);
  // "Class A-1" has a sibling: Accel's class A-2 stands in the notes only. A count under a neutral name can be another class (Inter & Co).
  if (!/^[A-Z]$/.test(letter || '') || more.length || counted.class !== '') return null;
  const known = covers.filter((c) => c.filed <= asOf), last = new Map();
  const others = known.flatMap((c) => [...c.balance, ...c.counts.map((n) => ({ ...n, day: n.asOf }))]).map((r) => ({ ...r, key: classKey(r.class) })).filter((r) => r.key && r.key !== letter);
  for (const r of others) if (r.day > (last.get(r.key) || '')) last.set(r.key, r.day);
  if (others.some((r) => r.value > 0 && r.day === last.get(r.key))) return null;
  const yearly = known.filter((c) => /^(10-KT?|20-F|40-F)(\/A)?$/.test(c.form) && c.balance.length && c.filed < cover.filed && days(c.filed, cover.filed) <= 400).sort((a, b) => b.filed.localeCompare(a.filed))[0];
  for (const c of yearly && !/^(10-K|20-F|40-F)/.test(cover.form) ? [cover, yearly] : [cover]) {
    const day = c.counts.map((n) => n.asOf).sort().pop(), counts = c === cover ? [counted.value] : c.counts.filter((n) => n.asOf === day && n.value > 0 && (n.class === '' || classKey(n.class) === letter)).map((n) => n.value);
    const { fits, zero, ownRow, count, day: balanceDay } = balanceOfClass(c, letter, counts), sheet = sheets.has(c.accn) ? classesOnSheet(sheets.get(c.accn)) : null;
    if (fits === false || (sheet && [...sheet.named].some((k) => k !== letter && !zero.includes(k)))) return null;
    const proof = { accn: c.accn, form: c.form, day: balanceDay, count };
    if (fits && ownRow && zero.length) return { by: 'other-class-counted-as-zero', ...proof, zero };
    if (fits && sheet?.inLine.has(letter)) return { by: 'only-class-on-balance-sheet', ...proof };
    if (sheet && !sheet.single) return null;
  }
  return null;
}

/**
 * Market value of one firm on the data day.
 * @param {{covers: object[], tickers: string[], prices: Map<string, {price: number, currency: string, day: string}>, receipts?: (boolean|null), unread?: object[], events?: object[], sheets?: Map<string, object[]>, asOf: string}} input
 *   covers: cover pages of the CIK; tickers: every ticker SEC lists for it; prices: by symbolKey; receipts: whether the filer ever
 *   registered depositary receipts (form F-6), null when its filing list does not reach back; unread: filings and lists that could change the
 *   count and were not read, any of which empties the value; events: corporate actions after the
 *   count, as { kind, day, accn }, each of which empties the value unless marked `included`; sheets: rows { concept, label, values } of the
 *   printed balance sheets by accession number, needed only for a listing that names a class beside a count without one.
 * @returns {object} { value, reason, currency, classes, asOf, unverifiedSince, ageDays, priceDay, accn, form, filed, onlyClass? }. A value does
 *   not contain issues, conversions and buybacks after `unverifiedSince`. With a count older than 200 days the value stays empty and
 *   the same sum stands in `estimate`.
 */
function officialMarketValue({ covers, tickers, prices, receipts = false, unread = [], events = [], sheets = new Map(), asOf }) {
  const cover = newestCover(covers, asOf);
  if (!cover) return empty('no-periodic-report');
  const base = { accn: cover.accn, form: cover.form, filed: cover.filed, asOf: cover.asOf, unverifiedSince: cover.asOf, ageDays: cover.asOf ? days(cover.asOf, asOf) : null, classes: [] };
  const counted = countedClasses(cover);
  if (counted.reason) return empty(counted.reason, base);
  const classes = base.classes = linkListings(cover, counted.classes);
  const quote = () => { for (const c of classes) { const q = c.symbols.map((s) => prices.get(s)).find(Boolean); c.price = q?.price ?? null; c.currency = q?.currency ?? null; c.priceDay = q?.day ?? null; } };
  quote();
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
  // Whether all classes are there is one question, whether the count of the listed one holds another: a lower bound needs the second answered.
  const conflict = scaleConflict(cover, classes), open = events.filter((e) => !e.included);
  // A split into more shares leaves the old count too low, never too high (lib/sec-share-events.js): it empties the value and leaves the lower bound.
  if (open.length && open.every((e) => e.oldCountIsLow)) base.oldCountIsLow = true;
  const against = conflict ? 'count-contradicts-balance-sheet' : unread.length ? 'later-filing-not-read' : open.length && !base.oldCountIsLow ? 'corporate-action-after-count:' + open[0].kind : null;
  const partial = (reason, extra) => empty(reason, { ...base, ...extra, ...(against && { against }) });
  if (counted.unsettled) return partial(counted.unsettled);
  const hidden = hiddenClasses(cover, classes);
  if (hidden.length) return partial('class-missing-on-cover', { hidden });
  // Firms registered under 12(g) print no symbol, and a symbol can change after the filing: SEC's ticker list then names the listing.
  if (classes.length === 1 && own.length === 1 && !classes[0].otherClassListed && classes[0].symbols[0] !== own[0] && classes[0].symbols.length <= 1) Object.assign(classes[0], { symbols: own, listingProof: 'sec-ticker-list', ...(classes[0].symbols.length && { symbolOnCover: classes[0].symbols[0] }) });
  quote();
  const unlettered = classes.length === 1 && !classLetter(classes[0].class) && classLetter(classes[0].title);
  // Inter & Co tags only its class B, under a neutral name, beside the listing of class A.
  const alone = unlettered ? onlyClass(cover, classes[0], covers, sheets, asOf) : null;
  if (unlettered && !alone) return partial('other-classes-not-excluded');
  if (alone) base.onlyClass = alone;
  if (conflict) return empty('count-contradicts-balance-sheet', { ...base, conflict });
  if (unread.length) return empty('later-filing-not-read', { ...base, unread });
  if (open.length) return empty('corporate-action-after-count:' + open[0].kind, { ...base, events: open });
  const unlisted = classes.filter((c) => !c.symbols.length);
  if (unlisted.length) return empty(unlisted.length === classes.length ? 'listing-of-class-unclear' : 'class-not-listed', { ...base, unlisted: unlisted.map((c) => c.class) });
  if (classes.some((c) => !Number.isFinite(c.price) || c.price <= 0)) return empty('no-price-for-a-class', base);
  if (classes.some((c) => c.currency !== 'USD')) return empty('price-not-in-usd', base);
  if (classes.some((c) => !c.priceDay || c.priceDay > asOf || days(c.priceDay, asOf) > MAX_PRICE_AGE)) return empty('price-too-old', base);
  const value = classes.reduce((s, c) => s + c.value * c.price, 0), more = { ...base, currency: 'USD', priceDay: classes.map((c) => c.priceDay).sort()[0] };
  return base.ageDays > MAX_AGE ? empty('count-too-old', { ...more, estimate: value }) : { ...more, value, reason: null };
}

module.exports = { symbolKey, titleKind, adrRatio, classesNamed, classLetter, coversOf, coverRowsFromInstance, newestCover, officialMarketValue };
