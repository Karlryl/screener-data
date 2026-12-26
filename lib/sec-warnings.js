'use strict';
/**
 * lib/sec-warnings.js: official warning signs of a US listing from its SEC filing list (no network, no files).
 *
 * Kinds: auditor change (8-K item 4.01), statements not to be relied on (4.02), bankruptcy (1.03), late annual or quarterly report
 * (NT 10-K, NT 20-F, NT 10-Q). The filer types the item code in by hand, so an item counts only when the main document speaks of it under its heading;
 * otherwise it is listed as `unclear`. The form of a late notice speaks for itself. Every row says what could be seen for this firm at all:
 * a foreign filer has no 8-K items, a list that was not read says nothing. The output describes days that are over, never the state of a firm today.
 */
const { isIndexDay } = require('./sec-daily-index.js');

const SCHEMA = 'sec-warnings/v1', WINDOW_MONTHS = 24, DAY = 86400000;
/** Originals of a correction are looked for this far back; they are shown as reference only. */
const KEEP_MONTHS = 36;
/** Longest quiet time of a firm that still reports: the tenth month of a year to the late deadline of the annual report, and a year plus the deadline of a 20-F. */
const QUARTERLY_DAYS = 200, YEARLY_DAYS = 500;
/** A late notice whose period lies closer to its own filing day than this names no period: many filers enter the filing day. */
const NO_PERIOD_DAYS = 15;
const MAX_INDEX_DAYS_BEHIND = 3, MIN_SHARE = 0.4;
/** Largest normal loss between two published files. Measured on the 24 exports from 2026-11-24 to 2026-12-26: at most 26 of 4,296 US listings
 * (0.6 %) left from one to the next. Five times that also covers a few missed runs; nothing but a failure takes more. */
const MAX_LOSS = 0.03;

const KINDS = {
  'auditor-change': { item: '4.01', title: "changes?\\s+(?:in|of|to)\\s+.{0,60}?\\b(?:accountants?|auditors?|accounting\\s+firms?)\\b" },
  'non-reliance': { item: '4.02', title: 'non[\\s-]*reliance\\s+(?:on|upon)\\b' },
  bankruptcy: { item: '1.03', title: 'bankruptcy\\s*(?:or|and|/|&|,)\\s*receivership\\b' },
  'late-annual': { form: /^NT (?:10-KT?|20-F)(?:\/A)?$/, next: /^(?:10-KT?|20-F|40-F)(?:\/A)?$/ },
  'late-quarterly': { form: /^NT 10-QT?(?:\/A)?$/, next: /^10-QT?(?:\/A)?$/ },
};
const DOMESTIC = /^10-[KQ]T?$/, FOREIGN = /^(?:20-F|40-F|6-K)$/, CURRENT = /^8-K/, ENDED = /^15F-/, SUCCESSOR = /^8-K(?:12|15)/, AMENDED = /\/A$/;

const isDay = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const plus = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10), age = (day, asOf) => (Date.parse(asOf) - Date.parse(day)) / DAY;
const later = (a, b) => (b && b > a ? b : a);

/** The same day some months earlier, or the last day of that month. */
function monthsBefore(day, n) {
  const [y, m, d] = day.split('-').map(Number), first = new Date(Date.UTC(y, m - 1 - n, 1)), last = new Date(Date.UTC(y, m - n, 0)).getUTCDate();
  return first.toISOString().slice(0, 8) + String(Math.min(d, last)).padStart(2, '0');
}

/**
 * First day of the look-back.
 * @param {string} asOf Data day. @returns {string} The day 24 months earlier.
 */
function windowStart(asOf) { return monthsBefore(asOf, WINDOW_MONTHS); }

/**
 * Address of the page on which SEC lists the documents of a filing.
 * @param {string} cik Ten digits. @param {string} accn Accession number. @returns {string} Index page.
 */
function filingUrl(cik, accn) { return 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/' + accn + '-index.htm'; }

/**
 * The older pages of a filing list that reach into the look-back and therefore must be read too.
 * @param {object} subs SEC submissions file. @param {string} asOf Data day. @returns {string[]} File names.
 */
function olderPages(subs, asOf) { return (subs.filings.files || []).filter((p) => !(p.filingTo < windowStart(asOf))).map((p) => p.name); }

const COLUMNS = { accn: 'accessionNumber', filed: 'filingDate', event: 'reportDate', form: 'form', items: 'items', document: 'primaryDocument' };
/** Rows of one page of the list. A page whose columns do not fit each other is not a list. */
function rowsOf(page) {
  const n = page?.accessionNumber?.length;
  if (!Number.isInteger(n) || Object.values(COLUMNS).some((c) => !Array.isArray(page[c]) || page[c].length !== n)) throw new Error('filing list with missing columns');
  return page.accessionNumber.map((_, i) => Object.fromEntries(Object.entries(COLUMNS).map(([k, c]) => [k, page[c][i] || ''])));
}

const plainName = (s) => s.toUpperCase().replace(/\/[A-Z]{2,3}\/?\s*$/, '').replace(/[^A-Z0-9]/g, '');
/** The name on the filing day when it was another one than today's; new spelling alone is no new name. */
function nameOn(subs, day) {
  const old = (subs.formerNames || []).filter((n) => n.from && n.to && n.from.slice(0, 10) <= day && day <= n.to.slice(0, 10)).sort((a, b) => (a.from < b.from ? 1 : -1))[0];
  return old && plainName(old.name) !== plainName(subs.name || '') ? old.name : null;
}

/**
 * The report a late notice announced: the first one for the same period (a correction counts when the notice came after the report itself), and
 * when the notice names no period the first report after it. Null says that none was found, not that none exists.
 */
function reportAfter(rows, notice, forms) {
  const after = rows.filter((x) => x.filed >= notice.filed && forms.test(x.form)), same = after.find((x) => x.event === notice.event);
  return same || (notice.event && age(notice.event, notice.filed) > NO_PERIOD_DAYS ? null : after.find((x) => !AMENDED.test(x.form))) || null;
}

/**
 * What the filing list of one firm says, reduced to the filings that matter. It holds until the firm files again; the look-back is applied later.
 * @param {object} subs SEC submissions file. @param {{asOf: string, pages?: Object<string, object>}} opt Data day and the older pages by file name.
 * @returns {{complete: boolean, since: (string|null), domestic: string, foreign: string, yearly: string, notice: string, ended: string, successor: string, names: string[], items: object[]}} `since`: first
 *   report of a firm whose whole list was seen, else null. `domestic`, `foreign`, `yearly`, `notice`, `ended`: last day with a 10-K or 10-Q, with
 *   any foreign report, with a 20-F or 40-F, with a late notice, and with a foreign firm's notice that its duty to report ends (15F). The domestic Form 15 can
 *   concern one class of paper or a plan while the shares go on trading, so it ends nothing here. `successor`: last day with a notice that this number took
 *   over from another registrant (8-K12B, 8-K12G3, 8-K15D5). `names`: the tickers SEC ties to this number.
 */
function readList(subs, { asOf, pages = {} }) {
  const needed = olderPages(subs, asOf), files = subs.filings.files || [];
  const rows = [subs.filings.recent, ...needed.filter((n) => pages[n]).map((n) => pages[n])].flatMap(rowsOf).filter((r) => r.filed && r.filed <= asOf).sort((a, b) => (a.filed === b.filed ? (a.accn < b.accn ? -1 : 1) : a.filed < b.filed ? -1 : 1));
  const last = (test) => rows.filter((r) => test(r.form)).pop()?.filed || '', isNotice = (f) => KINDS['late-annual'].form.test(f) || KINDS['late-quarterly'].form.test(f);
  const first = rows.find((r) => DOMESTIC.test(r.form) || FOREIGN.test(r.form) || CURRENT.test(r.form) || isNotice(r.form));
  const items = [], from = monthsBefore(asOf, KEEP_MONTHS);
  for (const r of rows) {
    if (r.filed < from) continue;
    const codes = CURRENT.test(r.form) ? r.items.split(',').map((s) => s.trim()) : [];
    for (const [kind, k] of Object.entries(KINDS)) {
      if (k.item ? !codes.includes(k.item) : !k.form.test(r.form)) continue;
      const next = k.next && reportAfter(rows, r, k.next);
      items.push({ kind, form: r.form, filed: r.filed, event: r.event, accn: r.accn, document: r.document, nameThen: nameOn(subs, r.filed), nextReport: next ? { filed: next.filed, form: next.form, accn: next.accn } : null });
    }
  }
  return { complete: needed.every((n) => pages[n]), since: files.length > needed.length ? null : first?.filed || null, domestic: last((f) => DOMESTIC.test(f)), foreign: last((f) => FOREIGN.test(f)), yearly: last((f) => /^[24]0-F$/.test(f)), notice: last(isNotice), ended: last((f) => ENDED.test(f)), successor: last((f) => SUCCESSOR.test(f)), names: subs.tickers || [], items };
}

/** What can be seen for a firm: every kind, only late reports, or nothing. */
function checkState(list, { asOf, pending }) {
  const none = (reason) => ({ check: 'none', reason, from: null }), start = windowStart(asOf);
  if (!list || !list.complete) return none('list-not-read');
  if (pending) return none('filing-not-seen-yet');
  // A new holding company: the reports so far stand under the number of the firm it follows, which is not read.
  if (list.successor && !list.domestic && !list.foreign) return none('new-registrant');
  const recent = (day, days) => day !== '' && age(day, asOf) <= days;
  if (list.ended && list.ended >= later(list.domestic, list.foreign)) return none('no-regular-reports');
  // A firm that went from foreign to domestic reports had no 8-K duty before: checked from the day after its last foreign report.
  if (list.domestic > list.foreign) return recent(later(list.domestic, list.notice), QUARTERLY_DAYS) ? { check: 'full', reason: null, from: later(later(start, list.since), list.foreign && plus(list.foreign, 1)) } : none('no-regular-reports');
  if (recent(list.foreign, QUARTERLY_DAYS) || recent(list.yearly, YEARLY_DAYS)) return { check: 'late-reports-only', reason: null, from: later(start, list.since) };
  return none('no-regular-reports');
}

/**
 * State of the check, signs and unclear codes of one firm on one day.
 * @param {(object|null)} list Result of readList, null when the list was never read.
 * @param {{asOf: string, cik: string, texts?: Object<string, Object<string, string>>, pending?: boolean}} opt Data day, CIK, per accession and kind what
 *   the text said (result of itemSays), and whether SEC's index names a filing the list does not show yet.
 * @returns {{check: string, reason: (string|null), from: (string|null), signs: object[], unclear: object[]}} Newest first.
 */
function judge(list, { asOf, cik, texts = {}, pending = false }) {
  const signs = [], unclear = [], start = windowStart(asOf), items = list?.items || [], ref = (r) => ({ filed: r.filed, accn: r.accn, url: filingUrl(cik, r.accn) }), signOf = new Map();
  for (const r of items) {
    if (r.filed < start || r.filed > asOf) continue;
    const correction = AMENDED.test(r.form), text = KINDS[r.kind].item ? texts[r.accn]?.[r.kind] : 'confirmed';
    // A correction repeats the day of the event; one without that original stands for itself.
    const original = correction && r.event ? items.filter((o) => o.kind === r.kind && o.event === r.event && o.filed <= r.filed && !AMENDED.test(o.form)).pop() : null, sign = original && signOf.get(original);
    if (sign && (text === 'confirmed' || text === 'mention')) { sign.amended.push(ref(r)); continue; }
    if (text !== 'confirmed') { unclear.push({ kind: r.kind, form: r.form, ...ref(r), why: text ? 'code-and-text-differ' : 'text-not-read' }); continue; }
    const next = r.nextReport;
    signOf.set(r, { kind: r.kind, form: r.form, ...ref(r), amends: original ? ref(original) : null, amended: [], nameThen: r.nameThen, nextReport: next && { filed: next.filed, form: next.form, url: filingUrl(cik, next.accn) } });
    signs.push(signOf.get(r));
  }
  return { ...checkState(list, { asOf, pending }), signs: signs.reverse(), unclear: unclear.reverse() };
}

/**
 * Both steps at once: from a filing list to signs and state of the check.
 * @param {object} subs SEC submissions file. @param {{asOf: string, texts?: object, pages?: object, pending?: boolean}} opt As for readList and judge.
 * @returns {{check: string, reason: (string|null), from: (string|null), signs: object[], unclear: object[]}} As judge.
 */
function classify(subs, opt) { return judge(readList(subs, opt), { ...opt, cik: String(subs.cik).padStart(10, '0') }); }

const NAMED = { nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', ndash: '-', mdash: '-', minus: '-', rsquo: "'", lsquo: "'", apos: "'", quot: '"', ldquo: '"', rdquo: '"', amp: '&', lt: '<', gt: '>', shy: '', zwnj: '', zwj: '' };
const CP1252 = { 145: "'", 146: "'", 147: '"', 148: '"', 150: '-', 151: '-', 160: ' ' };
const char = (n) => CP1252[n] ?? (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ');
const MARKED = /<(?:p|div|br|td|html)\b/i;
/** The paragraphs of a document as plain text: entities resolved, every kind of space and hyphen made the same. */
function paragraphs(html) {
  const marked = MARKED.test(html), lines = (marked ? html.replace(/\s+/g, ' ') : html).replace(/<!--.*?-->/gs, ' ').replace(/<(script|style|ix:header)\b.*?<\/\1\s*>/gis, ' ')
    .replace(/<\/?(?:p|div|tr|table|br|h[1-6]|li|ul|ol|hr|center|pre|body|title)\b[^>]*>/gi, '\n').replace(/<\/?t[dh]\b[^>]*>/gi, ' ').replace(/<[a-z/!?][^>]*>/gi, '')
    .replace(/&#x([0-9a-f]{1,6});?/gi, (_, h) => char(parseInt(h, 16))).replace(/&#(\d{1,7});?/g, (_, d) => char(Number(d))).replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m)
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019\u02bc`]/g, "'").split('\n');
  return lines.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

const NUMBER = '\\d\\s*\\.\\s*\\d\\d(?!\\d)(?:\\s*\\([a-z]\\)){0,2}', JOINT = '[\\s,;&/]{0,4}(?:and\\s+)?(?:items?\\s*)?', OPENING = '^(?:section\\s+\\d.{0,120}?)?[^a-z0-9]{0,8}';
/** The number of an item at the start of a paragraph. A sentence that goes on behind the number speaks about an item, it does not open one. */
const HEADING = new RegExp(OPENING + '(items?[\\s:#-]{0,4})?(' + NUMBER + '(?:' + JOINT + NUMBER + '){0,4})(?![\\s,]*(?:above|below|of|is|are|was|were|to|in|and|or|shall|as|herein|hereof|by)\\b)', 'i');
const NOTE = /^[^a-z0-9]{0,8}(?:introductory|explanatory) note\b(?! and)/i, ITEM_ALONE = new RegExp(OPENING + 'items?[^a-z0-9]*$', 'i'), END = /^[^a-z]{0,8}(?:signatures?|exhibit index|index to exhibits)[^a-z]*$|^pursuant to the requirements? of the securities/i, MAX_TITLE = 220;
const PATTERNS = Object.fromEntries(Object.entries(KINDS).filter(([, k]) => k.item).map(([kind, k]) => {
  const number = k.item.replace('.', '\\s*\\.\\s*');
  return [kind, { title: new RegExp('^[^a-z0-9]{0,8}(?:\\([a-z]\\)\\s*)?' + k.title, 'i'), repeated: new RegExp(number + '[^a-z0-9]{0,8}' + k.title + "|changes? in registrant's certifying accountants?", 'gi'), mention: new RegExp('\\bitems?\\s*(?:' + NUMBER + JOINT + '){0,4}' + number + '(?!\\d)|' + k.title, 'i') }];
}));
/** A verb of a full sentence. Titles have none: "Dismissal of Independent Registered Public Accounting Firm". */
const VERB = /\b(?:is|are|was|were|be|been|has|have|had|will|should|did|became|(?!(?:registered|certified|issued|completed|related|audited|unaudited|consolidated|limited|united|dated|combined|furnished|incorporated)\b)[a-z]+ed|withdrew)\b/i;
/** What one sentence in the body of an item must say. A press release under the heading, a risk notice or a pointer to an exhibit says nothing of the matter.
 * Regulation S-K 304(a) and its "reportable events" exist only for a change of the auditor, who is often named by the name of the firm alone. */
const SPEAKS = {
  'auditor-change': (t) => /\b304\s*\(a\)|\breportable events?\b/i.test(t) || /\b(?:accountants?|auditors?|(?:accounting|audit) firm)\b/i.test(t) && /\b(?:dismiss|resign|engage|appoint|reappoint|replac|declin|terminat|retain|select|chang|succe|remov|ceas|stand for|merge|combin|acqui|withdr\w+ as\b)/i.test(t),
  'non-reliance': (t) => /\b(?:statements?|financial|results|reports?|10-[kq]|filings?|releases?|audits?)\b/i.test(t) && !/forward-looking/i.test(t) && /\b(?:not|longer)\s+(?:\w+\s+){0,2}(?:rely|relied|reliable)\b|\bnon-?reliance\b|(?<!\bamend(?:s|ed|ing|ment)? and )\brestat(?!\w* (?:certificate|articles|by-?laws|credit|agreement))/i.test(t),
  bankruptcy: (t) => /\b(?:bankruptcy|chapter\s+(?:7|11|15)|receivers?|receivership|insolvency|liquidators?|joint administrators?|(?:in|into) administration)\b/i.test(t) && /\b(?:fil|commenc|petition|appoint|enter|confirm|order|approv|emerg)/i.test(t) && !/forward-looking|\brisks?\b|\bevents? of (?:bankruptcy|default)\b|\binsolvency events?\b/i.test(t),
};
/** A sentence that says the event did not happen confirms nothing. Another sentence can: a parent that did not file reports the petition of its subsidiary. */
const DENIES = {
  'auditor-change': /\bno\s+changes?\s+(?:of|in|to)\b.{0,60}\b(?:accountants?|auditors?|firm)\b|\b(?:has|have|had|did|does|is|was|were)\s+not\s+(?:\w+\s+)?(?:dismiss|resign|terminat|replac|chang|remov|appoint)/i,
  'non-reliance': /\bno\s+(?:\w+\s+)?restate|\bnot\s+(?:\w+\s+){0,2}(?:requir|need|necess)\w*\s+(?:\w+\s+){0,3}restat|\bnot\s+(?:\w+\s+)?(?:conclud|determin)\w*\s+that\b/i,
  bankruptcy: /\b(?:has|have|had|did|does|do|is|are|was|were)\s+not\s+(?:\w+\s+){0,2}(?:fil|commenc|petition|enter|subject|seek|sought|plan|intend|appoint)|\bno\s+(?:\w+\s+)?(?:petition|receiver|bankruptcy)\b/i,
};
/** A sentence by which the firm takes back its own earlier report of this event: it names the item or the original report, and that report is what is withdrawn or was filed
 * in error. An auditor who withdraws, a withdrawn audit report or guidance is something else. */
const TAKES_BACK = /\bwithdr(?:aws?|ew|awn|awing)\s+(?:(?:the|its|our|this|that|original|initial|earlier|prior|previous)\s+){0,3}(?:current\s+report|form\s+8-k|item\s+\d)|\b(?:current\s+report|form\s+8-k)\s+(?:\w+\s+){1,3}withdrawn\b|\b(?:checked|filed|submitted|reported|furnished)\s+(?:(?:under|pursuant|to|the|box|for|item|\d\.\d\d)\s+){0,6}(?:in\s+error|by\s+mistake)\b/i;
const takesBack = (t, kind) => TAKES_BACK.test(t) && (t.includes(KINDS[kind].item) || /\boriginal\s+(?:current\s+report|form\s+8-k|report|filing)\b/i.test(t));

/** The items of a document in their order: their numbers (none for a title that stands alone) and their text up to the next item, the exhibits or the signature. An
 * introductory or explanatory note in front of them is one too, with the number "note". */
function sections(lines) {
  const out = [];
  let open = null, note = null;
  lines.forEach((line, i) => {
    const split = ITEM_ALONE.test(line), at = HEADING.exec(split ? line + ' ' + (lines[i + 1] || '') : ITEM_ALONE.test(lines[i - 1] || '') ? '' : line), rest = at && !split ? line.slice(at[0].length) : '';
    // A number without the word "Item" opens one only with a title we know or with nothing behind it; prices and exhibit numbers look the same.
    if (END.test(line)) open = note = null;
    else if (NOTE.test(line)) out.push(note = { items: ['note'], text: [line.replace(NOTE, '')] }); // it can also stand inside an item, which goes on
    else if (at && (at[1] || Object.values(PATTERNS).some((p) => p.title.test(rest)))) { note = null; out.push(open = { items: at[2].match(/\d\s*\.\s*\d\d/g).map((x) => x.replace(/\s/g, '')), text: [rest] }); }
    else if (line.length <= MAX_TITLE && Object.values(PATTERNS).some((p) => p.title.test(line)) && open?.text.join('').replace(/[^a-z]/gi, '') !== '') out.push(open = { items: [], text: [line] });
    else for (const s of [open, note]) s?.text.push(line);
  });
  return out;
}

/** The parts of the same report a text takes in by reference: item numbers, "note" for the introductory note. An exhibit or another report is none. */
const takenIn = (sentence) => (/\bincorporated\b/i.test(sentence) && /\bby reference\b/i.test(sentence) && !/\bnot\b|\bnor\b/i.test(sentence) ? [...(sentence.match(/\b\d\.\d\d(?!\d)/g) || []), ...(/\b(?:introductory|explanatory) note\b/i.test(sentence) ? ['note'] : [])] : []);

/**
 * Whether a document reports the matter of an item: under the number of the item, or its title alone, a sentence of the body itself has to speak of it, or of a part of the
 * same report the body takes in by reference. The title, a list of contents, the exhibits and what stands under other items do not count.
 * @param {string} html Main document of the filing. @param {string} kind Kind with an item code. @returns {('confirmed'|'mention'|'none')} `mention`: the item or its title
 *   is named somewhere, enough for a correction of a confirmed filing and for nothing else. `none` also when the text denies the event or takes the report of it back.
 *   One sentence that reports the event wins over both.
 */
function itemSays(html, kind) {
  const p = PATTERNS[kind], lines = paragraphs(html), plain = !MARKED.test(html), all = sections(lines);
  // Lines of a plain text file break inside a sentence.
  const sentences = (s) => { const text = s.text.map((l) => l.replace(p.repeated, ' ')); return (plain ? [text.join(' ')] : text).flatMap((l) => l.split(/(?<=[a-z]{3}[.;]|\)\.)\s+(?=[A-Z])/)); };
  const speaks = (list) => list.some((t) => VERB.test(t) && SPEAKS[kind](t) && !DENIES[kind].test(t) && !takesBack(t, kind)), notes = all.filter((o) => o.items[0] === 'note').flatMap(sentences);
  let denied = false;
  for (const s of all) {
    if (s.items.length ? !s.items.includes(KINDS[kind].item) : !p.title.test(s.text[0])) continue;
    const own = sentences(s), others = new Set(own.flatMap(takenIn));
    if (speaks(own) || all.some((o) => o !== s && o.items.some((x) => others.has(x)) && speaks(sentences(o)))) return 'confirmed';
    denied = denied || own.some((t) => DENIES[kind].test(t)) || [...own, ...notes].some((t) => takesBack(t, kind));
  }
  return !denied && lines.some((l) => p.mention.test(l)) ? 'mention' : 'none';
}

/**
 * The published file.
 * @param {{asOf: string, indexedThrough: string, tickers: Object<string, (string|null)>, firms: Object<string, object>}} run Data day, last day of SEC's index that was
 *   read without a gap before it, CIK per listing (null: not in SEC's list) and the result of judge per CIK.
 * @returns {object} Schema sec-warnings/v1.
 */
function buildFile({ asOf, indexedThrough, tickers, firms }) {
  const rows = [], without = [];
  for (const ticker of Object.keys(tickers).sort()) {
    const cik = tickers[ticker];
    if (cik) rows.push({ ticker, cik, ...firms[cik] }); else without.push({ ticker, reason: 'not-in-sec-ticker-list' });
  }
  return { schema: SCHEMA, asOf, indexedThrough, windowMonths: WINDOW_MONTHS, windowStart: windowStart(asOf), rows, without, counts: countsOf(rows, without) };
}

function countsOf(rows, without) {
  const n = (check) => rows.filter((r) => r.check === check).length, reasons = {};
  for (const { reason } of without) reasons[reason] = (reasons[reason] || 0) + 1;
  return { listings: rows.length + without.length, full: n('full'), lateReportsOnly: n('late-reports-only'), none: n('none'), withSigns: rows.filter((r) => r.signs?.length).length, unclear: rows.filter((r) => r.unclear?.length).length, without: reasons };
}

const TICKER = /^[A-Z][A-Z0-9]*(-[A-Z0-9]+)?$/, REASONS = ['list-not-read', 'filing-not-seen-yet', 'no-regular-reports', 'new-registrant'];
const keys = (o) => Object.keys(o || {}).sort().join(',');

/** What is wrong with one row, or null. */
function rowError(r, file) {
  if (keys(r) !== 'check,cik,from,reason,signs,ticker,unclear' || !Array.isArray(r.signs) || !Array.isArray(r.unclear)) return 'fields';
  if (!TICKER.test(r.ticker) || !/^\d{10}$/.test(r.cik)) return 'ticker or cik';
  if (r.check === 'none' ? !REASONS.includes(r.reason) || r.from !== null : !['full', 'late-reports-only'].includes(r.check) || r.reason !== null || !isDay(r.from) || r.from < file.windowStart || r.from > file.asOf) return 'state of the check';
  const refBad = (x, form, first) => !isDay(x.filed) || x.filed > file.asOf || x.filed < first || x.url !== filingUrl(r.cik, x.accn || '') || !/^\d{10}-\d\d-\d{6}$/.test(x.accn) || form === '';
  const kindBad = (x) => !KINDS[x.kind] || !(KINDS[x.kind].item ? CURRENT.test(x.form) : KINDS[x.kind].form.test(x.form));
  for (const s of r.signs) {
    if (keys(s) !== 'accn,amended,amends,filed,form,kind,nameThen,nextReport,url' || kindBad(s) || refBad(s, s.form, file.windowStart)) return 'sign';
    if (!Array.isArray(s.amended) || s.amended.some((a) => keys(a) !== 'accn,filed,url' || refBad(a, 'x', s.filed)) || (s.amends && (keys(s.amends) !== 'accn,filed,url' || refBad(s.amends, 'x', ''))) || (s.amends && !AMENDED.test(s.form))) return 'correction';
    if (s.nameThen !== null && (typeof s.nameThen !== 'string' || !s.nameThen || s.nameThen.length > 200 || /[<>\u0000-\u001f]/.test(s.nameThen))) return 'former name';
    const n = s.nextReport;
    if (n && (keys(n) !== 'filed,form,url' || !KINDS[s.kind].next?.test(n.form) || !isDay(n.filed) || n.filed < s.filed || n.filed > file.asOf || !n.url.startsWith('https://www.sec.gov/Archives/edgar/data/' + Number(r.cik) + '/'))) return 'next report';
  }
  for (const u of r.unclear) if (keys(u) !== 'accn,filed,form,kind,url,why' || kindBad(u) || !KINDS[u.kind].item || refBad(u, u.form, file.windowStart) || !['code-and-text-differ', 'text-not-read'].includes(u.why)) return 'unclear entry';
  return null;
}

/**
 * Everything that forbids publishing a file.
 * @param {object} file Parsed file. @param {string} today Day of the run. @returns {string[]} Empty when it is good.
 */
function fileErrors(file, today) {
  const { rows, without } = file || {}, out = [];
  if (file?.schema !== SCHEMA || keys(file) !== 'asOf,counts,indexedThrough,rows,schema,windowMonths,windowStart,without' || !Array.isArray(rows) || !Array.isArray(without)) return ['schema or fields'];
  if (file.asOf !== today) return ['built for ' + file.asOf + ', not for ' + today];
  if (file.windowMonths !== WINDOW_MONTHS || file.windowStart !== windowStart(today)) out.push('look-back');
  if (!isDay(file.indexedThrough) || file.indexedThrough >= today) out.push('indexedThrough');
  else {
    let behind = 0;
    for (let day = plus(file.indexedThrough, 1); day < today; day = plus(day, 1)) if (isIndexDay(day)) behind++;
    if (behind > MAX_INDEX_DAYS_BEHIND) out.push(behind + ' filing days behind SEC');
  }
  for (const r of rows) { const e = rowError(r, file); if (e) out.push(r?.ticker + ': ' + e); }
  for (const w of without) if (keys(w) !== 'reason,ticker' || !TICKER.test(w.ticker) || w.reason !== 'not-in-sec-ticker-list') out.push(w?.ticker + ': reason');
  const sorted = (l) => l.every((x, i) => !i || l[i - 1]?.ticker < x?.ticker), all = [...rows, ...without].map((x) => x?.ticker);
  if (new Set(all).size !== all.length || !sorted(rows) || !sorted(without)) out.push('a ticker twice or out of order');
  if (out.length) return out;
  const c = countsOf(rows, without);
  if (JSON.stringify(c) !== JSON.stringify(file.counts)) out.push('counts do not match the rows');
  if (c.full + c.lateReportsOnly < MIN_SHARE * c.listings || !c.listings) out.push('only ' + (c.full + c.lateReportsOnly) + ' of ' + c.listings + ' listings were checked');
  return out;
}

/**
 * What a new file would take away from the published one without a reason. A reader keeps its last valid copy only while no other valid file
 * replaces it, so a file that shrank wrongly would make signs vanish.
 * @param {object} file New file, already free of fileErrors. @param {object} previous Published file.
 * @param {{shrink?: boolean, lost?: string[]}} [accept] What somebody has looked at and wants all the same: fewer rows, and accession numbers of signs that go.
 * @returns {string[]} Empty when the new file may replace the old one.
 */
function lossErrors(file, previous, { shrink = false, lost = [] } = {}) {
  if (previous?.schema !== SCHEMA || !Array.isArray(previous.rows) || !Array.isArray(previous.without)) return ['the published file is not readable, nothing to compare with'];
  const out = [], full = (f) => f.rows.filter((r) => r.check === 'full').length;
  if (previous.asOf > file.asOf) out.push('the published file is newer: ' + previous.asOf);
  if (!shrink) for (const [what, now, before] of [['rows', file.rows.length, previous.rows.length], ['fully checked rows', full(file), full(previous)]]) if (now < before * (1 - MAX_LOSS)) out.push('only ' + now + ' ' + what + ' after ' + before);
  const rows = new Map(file.rows.map((r) => [r.ticker, r]));
  // A listing that left the export, or whose ticker SEC ties to no firm or to another one now, takes its signs along. Everywhere else a sign ends with the
  // look-back or becomes the correction of another one.
  for (const r of previous.rows) if (rows.get(r.ticker)?.cik === r.cik) for (const s of r.signs) {
    const there = rows.get(r.ticker).signs.some((n) => n.kind === s.kind && (n.accn === s.accn || n.amended.some((a) => a.accn === s.accn)));
    if (!there && s.filed >= file.windowStart && !lost.includes(s.accn)) out.push(r.ticker + ': sign ' + s.kind + ' of ' + s.filed + ' (' + s.accn + ') would vanish');
  }
  return out;
}

module.exports = { lossErrors, readList, judge, classify, itemSays, olderPages, windowStart, filingUrl, buildFile, fileErrors, KINDS };
