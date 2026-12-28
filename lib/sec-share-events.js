'use strict';
/**
 * lib/sec-share-events.js: corporate actions after the date of a share count, read from the filings themselves (W17 step 5b, shadow).
 *
 * Three signs, each from SEC: a split ratio in the XBRL of a report, dated after the count; the words of an 8-K or 6-K; and 8-K items
 * that name a completed merger or a change in control. A sign empties the market value; whether the count already includes the
 * action is not guessed. Announced but not yet effective splits are therefore held back too.
 */
// Splits and dividends in shares told without the words "stock split": "two-for-one split", "dividend of one additional share", "100% common stock dividend", "every eight shares exchanged for one".
const COUNT = '(?:\\d[\\d,.]*|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred)(?:-(?:one|two|three|four|five|six|seven|eight|nine))?)(?: ?\\(\\d[\\d,.]*\\))?';
const PLAIN = new RegExp('\\b' + COUNT + '[- ]for[- ]' + COUNT + '[ -](?:[\\w-]+ )?splits?\\b|\\bdividend of (?:an?|' + COUNT + ') (?:(?:additional|new|further|common|ordinary) )*shares?\\b|\\b' + COUNT + ' additional (?:common |ordinary )?shares?\\b[^.;]{0,60}\\bfor (?:each|every)\\b|\\b\\d+(?:\\.\\d+)?(?:%| percent) (?:common |share )*stock dividend\\b|\\b(?:each|every) ' + COUNT + ' (?:[\\w-]+ ){0,6}shares?\\b[^.;]{0,120}\\b(?:combined|exchanged|converted|reclassified|consolidated)\\b[^.;]{0,30}\\b(?:one|1)\\b', 'i');
/** A stock dividend the text says was decided or paid, also without a ratio or a day; not the terms of a plan or a note, nor cash on the common stock. */
const DECLARED = /\b(?:declared|approved|announced|authorized|paid|issued|distributed|completed) (?:an? |the |its )?(?:(?!(?:common|preferred|quarterly|pursuant|to|in|of|as|by|or|and)\b)[\w%.-]+ ){0,3}stock dividend\b/i;
/** The names of a split. Only a dated sentence with one of them can say that an undated split is old; a dated issue of "additional shares" cannot. */
const WORDS = /\b(?:stock|share|forward|reverse)[ -]+splits?\b|\bshare consolidation|consolidation of (?:its|the|our|all) (?:[\w-]+ ){0,4}shares|\bshare subdivision|(?:subdivision|sub-division) of (?:its|the|our|all|each) (?:[\w-]+ ){0,4}shares?|(?<!\b(?:common|preferred|preference|class [a-z]) )\bstock dividend|\bbonus issue|\bads ratio|ratio of (?:its|the|our) (?:american depositary|ads)/i;
/** "Two-for-one split" and "split of its common shares", which need no "stock" before the word. */
const LOOSE = /\b(?:for|to)[ -](?:one|1|\d+)(?:\s*\(\d+\))?[ -]+(?:\w+ )?splits?\b|\bsplits? of (?:its|the|our|all) (?:[\w-]+ ){0,5}(?:shares?|stock|ADSs?)\b/i;
const SPLIT = new RegExp(WORDS.source + '|' + LOOSE.source + '|' + PLAIN.source, 'i');
// Shares as payment; a merger for cash alone does not change the buyer's count.
const MERGER = /exchange ratio|right to receive [^$]{0,80}\b(?:\d[\d.,]*|a number of) (?:[\w().,"'/ -]{0,90} )?(?:shares|common units|ordinary shares)\b|consideration of (?:up to |approximately )?[\d,]+ shares|issued (?:an aggregate of |approximately )?[\d.,]+ (?:million )?(?:shares|common units|units)|stock consideration/i;
const AWARDS = /\b(?:options?|RSUs?|PSUs?|award|plan|committee|preferred)\b/i;   // how awards are converted or a plan is adjusted
const KEEP = new RegExp(SPLIT.source + '|' + MERGER.source, 'i');
// Boilerplate of plans, warrants and notes: what would happen to a contract if there ever were a split.
const CONTRACT = /in the event of|subject to (?:customary |appropriate |equitable )?adjust|(?:adjust(?:ed|ment|ments)?|reflect(?:ing)?) (?:for|to reflect|upon|in) (?:any|certain|customary|the event)|any (?:such )?(?:forward |reverse )?(?:stock|share) (?:split|dividend|consolidation)|(?:stock|share) splits?, (?:reverse|stock|share|combination|dividend|recapitali|subdivision|reorgani|consolidation)|(?:stock|share) dividends?, (?:stock|share|recapitali|split)|such as|similar (?:event|transaction|change)|or (?:other )?similar|e\.g\.|dilut(?:ion|ive) adjust/i;
const IN_FORCE = /\b(?:amendment|certificate|articles|split|combination|consolidation|subdivision)\b[^.;]{0,80}\beffective\b[^.;]{0,80}?\b((?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2} ?, 20\d\d)/gi;
const DONE = /\b(?:effect(?:ed|ive)|complet|implement|distribut|issued|paid)/i;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const NUMBER = '(?:\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|twenty-five|thirty|forty|fifty|one hundred)(?:\\s*\\(\\d+(?:\\.\\d+)?\\))?';
const RATIO = new RegExp('\\b' + NUMBER + '[- ]?(?:for|to|:)[- ]?' + NUMBER + '\\b', 'i');
const PAST = /retroactive|retrospective|adjusted (?:to|for)|restated|as adjusted|reflects? the/i;
/** How many days before a share count a split can have been announced that takes effect after it. */
const ANNOUNCED_DAYS = 120;
const CHANGE = /approv|declar|effect|announc|complet|implement|distribut|propos|consummat|authori[sz]|will|expect/i;

/**
 * The words of a filing document without its markup.
 * @param {string} html Document as filed. @returns {string} One line of text.
 */
function plainText(html) {
  return String(html || '').replace(/<(script|style|ix:header)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&(?:ldquo|rdquo|quot);|[\u201c\u201d]/g, '"').replace(/&(?:rsquo|lsquo|apos);|[\u2018\u2019]/g, "'").replace(/&[mn]dash;|[\u2010-\u2015]/g, '-').replace(/[\s\u00a0\u200b]+/g, ' ').trim();
}

/** Stands in a kept sentence before the two that follow it in the document: they can name the day of the split, but nothing in them speaks for or against one. */
const NEXT = ' \u00bb ', own = (s) => s.split(NEXT)[0];
/** The part of a sentence around its split or merger words: what else a long sentence says must not speak against them. */
const near = (kept) => { const s = own(kept), at = s.search(SPLIT) >= 0 ? s.search(SPLIT) : s.search(KEEP); return s.slice(Math.max(0, at - 220), Math.max(0, at) + 320).trim(); };
/**
 * The sentences of a filing document that name a split, a ratio change or shares issued in a merger.
 * @param {string} text From plainText.
 * @returns {{sentences: string[], length: number, inForce: string[]}} Every such sentence in full with the two behind it (see NEXT), the length of the text read, and daysInForce.
 */
function splitSentences(text) {
  const all = text.replaceAll(NEXT.trim(), ' ').split(/(?<=[.;!?])\s+(?=[A-Z("])|\s[\u2022\u25cf\u25aa]\s/).map((s) => s.trim());
  const sentences = [...new Set(all.flatMap((s, i) => (KEEP.test(s) ? [[s, ...all.slice(i + 1, i + 3)].join(NEXT)] : [])))];
  return { sentences, length: text.length, inForce: daysInForce(text) };
}

/**
 * Every calendar date written out in a sentence; a month without a day counts as its 28th.
 * @param {string} sentence One sentence. @returns {string[]} Dates as YYYY-MM-DD.
 */
function datesIn(sentence) {
  const out = [], pad = (n) => String(n).padStart(2, '0');
  for (const m of sentence.matchAll(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d\d)\b/gi)) out.push(m[3] + '-' + pad(MONTHS.indexOf(m[1].toLowerCase()) + 1) + '-' + pad(m[2]));
  for (const m of sentence.matchAll(/\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December),?\s+(20\d\d)\b/gi)) out.push(m[3] + '-' + pad(MONTHS.indexOf(m[2].toLowerCase()) + 1) + '-' + pad(m[1]));
  for (const m of sentence.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(20\d\d)\b/g)) out.push(m[3] + '-' + pad(m[1]) + '-' + pad(m[2]));
  for (const m of sentence.matchAll(/\bin\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d\d)\b/gi)) out.push(m[2] + '-' + pad(MONTHS.indexOf(m[1].toLowerCase()) + 1) + '-28');
  return out;
}

const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?';
/**
 * Every day that a text can mean, also abbreviated, in figures, without its day (then the 28th) or without its year (then that of the count, or the next
 * for the first months after a count late in the year). Only for what empties a value: a day too many costs a value, a day missed makes a wrong one.
 */
function anyDates(text, countDay) {
  const out = datesIn(text), year = Number(countDay.slice(0, 4)), add = (y, m, d) => out.push((String(y).length === 2 ? '20' + y : y) + '-' + String(m).padStart(2, '0') + '-' + String(d || 28).padStart(2, '0'));
  const month = (name) => MONTHS.findIndex((m) => m.startsWith(name.toLowerCase().slice(0, 3))) + 1, without = (m, d) => add(month(m) < 4 && countDay.slice(5, 7) > '09' ? year + 1 : year, month(m), d);
  for (const m of text.matchAll(new RegExp('\\b' + MONTH + '\\s*(\\d{1,2})?(?!\\d)(?:st|nd|rd|th)?(?:\\s*(?:,|of))?\\s*(20\\d\\d\\b)?', 'gi'))) if (m[3]) add(m[3], month(m[1]), m[2]); else if (m[2]) without(m[1], m[2]);
  for (const m of text.matchAll(new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+day)?(?:\\s+of)?[\\s-]+' + MONTH + '[\\s,-]*(20\\d\\d\\b)?', 'gi'))) if (m[3]) add(m[3], month(m[2]), m[1]); else without(m[2], m[1]);
  for (const m of text.matchAll(/\b(\d{1,2})([\/.-])(\d{1,2})\2(20\d\d|\d\d)\b/g)) { add(m[4], m[1], m[3]); add(m[4], m[3], m[1]); }
  for (const m of text.matchAll(/\b(20\d\d)[\/.-](\d{1,2})[\/.-](\d{1,2})\b/g)) add(m[1], m[2], m[3]);
  return out.filter((d) => Number(d.slice(5, 7)) <= 12 && Number(d.slice(8)) <= 31);
}
/**
 * The dates that can say when the split of a sentence takes effect: any later one near the split words, and any other of the year after the count, also in
 * one of the two sentences that follow if it speaks of shares and of something taking effect.
 * Which of several dates belongs to the split is not guessed; notes name the day they fall due years later.
 */
const TAKES_EFFECT = /\b(?:effective|effect|distribut\w*|payable|paid|pay|begin\w*|commenc\w*|trad(?:e|ing)|implement\w*|occur\w*|complet\w*|consummat\w*|issu(?:e|ed|able|ance)|receiv\w*|record|deliver\w*|made|will)\b/i, SHARES = /\b(?:shares?|stock|split|dividend|distribution|consolidation|ADSs?|ratio|basis|trading|record)\b/i;
const splitDates = (s, countDay) => { const year = new Date(Date.parse(countDay) + 365 * 86400000).toISOString().slice(0, 10); return [...anyDates(near(s), countDay), ...[own(s), ...s.split(NEXT).slice(1).filter((x) => TAKES_EFFECT.test(x) && SHARES.test(x))].flatMap((x) => anyDates(x, countDay)).filter((d) => d <= year)]; };
/**
 * The days on which a document that names a split says an amendment, a certificate or the split itself is or will be effective. The day often stands in the sentence after
 * the split, and the sentence on the split names the "Restated Certificate", which reads like an adjusted figure.
 * @param {string} text From plainText. @returns {string[]} Dates as YYYY-MM-DD, empty where the text names no split with a ratio or an amendment to effect one.
 */
function daysInForce(text) {
  const parts = text.replace(/\b([ap])\.m\.?/gi, '$1m').split(/(?<=[.;!?])\s+(?=[A-Z("])|\s[\u2022\u25cf\u25aa]\s/);
  if (!parts.some((s) => SPLIT.test(s) && !CONTRACT.test(s) && (RATIO.test(s) || PLAIN.test(s) || /\bto effect (?:the|a|an|its) /i.test(s)))) return [];
  return [...new Set(parts.flatMap((s) => [...s.matchAll(IN_FORCE)].flatMap((m) => datesIn(m[1]))))];
}

/**
 * Whether a document speaks of a split that a count of the given day cannot contain for certain.
 * @param {string[]} sentences From splitSentences. @param {string} countDay Date of the share count (YYYY-MM-DD).
 * @returns {{sentence: string, basis: ('date'|'no-date')}|null} The first telling sentence, or null.
 */
function splitAfter(sentences, countDay) {
  // What speaks for a later split is looked for in the whole sentence, what speaks against it only near its split words.
  const telling = sentences.filter((s) => SPLIT.test(own(s)) && !CONTRACT.test(near(s)));
  // A count of the very day of a split may stand before or after it.
  const dated = telling.find((s) => splitDates(s, countDay).some((d) => d > countDay) || (DONE.test(own(s)) && anyDates(own(s), countDay).includes(countDay)));
  if (dated) return { sentence: near(dated), basis: 'date' };
  // Without any date only a sentence that does something counts: a past split is named with its date or as an adjustment.
  // A report that dates its split to the weeks before the count has only repeated it (Monster: issued on 10 August, count of 30 October).
  const recent = new Date(Date.parse(countDay) - 200 * 86400000).toISOString().slice(0, 10);
  if (sentences.some((s) => WORDS.test(near(s)) && !CONTRACT.test(near(s)) && datesIn(near(s)).some((d) => d >= recent && d <= countDay))) return null;
  const open = telling.find((s) => !datesIn(near(s)).length && (((RATIO.test(own(s)) || PLAIN.test(own(s))) && CHANGE.test(own(s))) || DECLARED.test(own(s))) && !PAST.test(near(s)));
  return open ? { sentence: near(open), basis: 'no-date' } : null;
}

const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen'], TENS = { twenty: 20, 'twenty-five': 25, thirty: 30, forty: 40, fifty: 50, 'one hundred': 100 };
const numberOf = (word) => { const w = word.toLowerCase().replace(/\s*\(.*$/, '').trim(); return TENS[w] || NUMBER_WORDS.indexOf(w) + 1 || Number(w); };
/**
 * The split ratios a sentence names beside its split words, as new shares per old one.
 * @param {string} sentence From splitSentences. @returns {number[]} Such as 2 for "two-for-one" or "100% stock dividend", 0.1 for "one-for-ten"; empty for contract wording.
 */
function namedRatios(sentence) {
  const s = own(sentence), at = s.search(SPLIT), out = new Set();
  if (at < 0 || CONTRACT.test(near(sentence))) return [];
  const text = s.slice(Math.max(0, at - 120), at + 200);
  for (const m of text.matchAll(new RegExp('\\b(' + NUMBER + ')(?:[- ]?(?:for|to)[- ]?|:(?!0))(' + NUMBER + ')\\b', 'gi'))) out.add(numberOf(m[1]) / numberOf(m[2]));
  for (const m of text.matchAll(/\b(\d+(?:\.\d+)?) ?(?:%|percent) (?:common |special |ordinary )?(?:stock|share) dividend|(?:stock|share) dividend of (\d+(?:\.\d+)?) ?(?:%|percent)/gi)) out.add(1 + Number(m[1] || m[2]) / 100);
  return [...out].filter((r) => r > 0 && r !== 1 && Number.isFinite(r));
}
/**
 * Whether the share count itself has changed by a split ratio from one report to the next, in every class both name.
 * @param {number} ratio From namedRatios. @param {Array<Array<{class: string, value: number, day: string}>>} counts The counts of each report.
 * @returns {boolean} True when the split is in the count; never for a change of a quarter or less, which new shares or buybacks can make as well.
 */
function inCount(ratio, counts) {
  if (Math.max(ratio, 1 / ratio) <= 1.25) return false;
  const reports = counts.filter((c) => c.length).sort((a, b) => (a[0].day < b[0].day ? -1 : 1));
  return reports.some((now, i) => {
    const pairs = i ? now.flatMap((c) => reports[i - 1].filter((b) => b.class === c.class && b.value > 0).map((b) => c.value / b.value)) : [];
    // "One-for-ten" and "ten-to-one" name the same consolidation, so both directions count.
    return pairs.length > 0 && [ratio, 1 / ratio].some((r) => pairs.every((p) => Math.abs(p / r - 1) <= 0.12));
  });
}

/**
 * All open corporate actions of one firm after its share count.
 * @param {{countDay: string, asOf: string, covers: object[], documents: object[], filings: object[], older: (object[][]|undefined)}} input
 *   covers: cover pages with their split ratios; documents: read documents with the result of splitSentences, also those of the ANNOUNCED_DAYS before the count, whose
 *   split counts when it is dated after the count or its ratio is not in the count; filings: { form, filed, items, accn }; older: counts of earlier reports.
 * @returns {Array<{kind: string, day: string, accn: string, text: (string|undefined)}>} Empty when none was found.
 */
function actionsAfter({ countDay, asOf, covers, documents, filings, older = [] }) {
  const out = [], seen = new Set(), add = (kind, day, accn, text) => { if (!seen.has(kind)) { seen.add(kind); out.push({ kind, day, accn, ...(text && { text: text.slice(0, 400) }) }); } };
  for (const c of covers) if (c.filed <= asOf) for (const s of c.splits)
    if (s.day > countDay && s.value !== 1 && s.value > 0 && !/LegalEntity|ConsolidatedEntities|SubsidiarySale|Preferred|Repurchase|BusinessAcquisition/.test(s.where)) add('split-ratio-in-report', s.day, c.accn, 'ratio ' + s.value);
  const counts = [...older, ...covers.filter((c) => c.filed <= asOf && c.counts).map((c) => c.counts.map((x) => ({ class: x.class, value: x.value, day: x.asOf })))];
  for (const d of documents) {
    if (d.filed > asOf) continue;
    const hit = splitAfter(d.sentences, countDay);
    const force = d.inForce?.find((day) => day >= countDay), tells = hit && (d.filed >= countDay || hit.basis === 'date');
    if (tells || force) add('split-in-' + d.form.replace(/\/A$/, ''), d.filed, d.accn, tells ? hit.sentence : 'in force from ' + force);
    // A split can be dated in more ways than can be read. A ratio that the count itself has not made is open, whatever the text says about its day.
    const open = d.sentences.find((s) => namedRatios(s).some((r) => !inCount(r, counts)));
    if (open) add('split-ratio-not-in-count', d.filed, d.accn, near(open));
    const paid = d.filed >= countDay && /\b2\.01\b/.test(d.items || '') && d.sentences.find((s) => MERGER.test(own(s)) && !AWARDS.test(near(s)));
    if (paid) add('merger-completed-with-shares', d.filed, d.accn, near(paid));
  }
  for (const f of filings) {
    if (f.filed > asOf || f.filed < countDay) continue;
    // Item 3.02 (unregistered sale of shares) beside a completed acquisition: the seller was paid in shares.
    if (/^8-K/.test(f.form) && /\b2\.01\b/.test(f.items || '') && /\b3\.02\b/.test(f.items || '')) add('merger-completed-with-shares', f.filed, f.accn);
    if (/^8-K12[BG]/.test(f.form)) add('successor-registrant', f.filed, f.accn);
    if (/^8-K/.test(f.form) && /\b5\.01\b/.test(f.items || '')) add('change-in-control', f.filed, f.accn);
  }
  return out;
}

module.exports = { ANNOUNCED_DAYS, plainText, splitSentences, datesIn, splitAfter, namedRatios, inCount, actionsAfter };
