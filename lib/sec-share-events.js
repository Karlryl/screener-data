'use strict';
/**
 * lib/sec-share-events.js: corporate actions after the date of a share count, read from the filings themselves (W17 step 5b, shadow).
 *
 * Three signs, each from SEC: a split ratio in the XBRL of a report, dated after the count; the words of an 8-K or 6-K; and 8-K items
 * that name a completed merger or a change in control. A sign empties the market value; whether the count already includes the
 * action is not guessed. Announced but not yet effective splits are therefore held back too. A hold ends when the filings say that the split was
 * carried out before the day of the count or called off, or when the count itself has changed by its ratio; a newer report alone ends nothing.
 */
// Splits and dividends in shares told without the words "stock split": "two-for-one split", "dividend of one additional share", "100% common stock dividend", "every eight shares exchanged for one".
const COUNT = '(?:\\d[\\d,.]*|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred)(?:-(?:one|two|three|four|five|six|seven|eight|nine))?)(?: ?\\(\\d[\\d,.]*\\))?';
const PLAIN = new RegExp('\\b' + COUNT + '[- ]for[- ]' + COUNT + '[ -](?:[\\w-]+ )?splits?\\b|\\bdividend of (?:an?|' + COUNT + ') (?:(?:additional|new|further|common|ordinary) )*shares?\\b|\\b' + COUNT + ' additional (?:common |ordinary )?shares?\\b[^.;]{0,60}\\bfor (?:each|every)\\b|\\b\\d+(?:\\.\\d+)?(?:%| percent) (?:common |share )*stock dividend\\b|\\b(?:each|every) ' + COUNT + ' (?:[\\w-]+ ){0,6}shares?\\b[^.;]{0,120}\\b(?:combined|exchanged|converted|reclassified|consolidated)\\b[^.;]{0,30}\\b(?:one|1)\\b', 'i');
/** A stock dividend the text says was decided or paid, also without a ratio or a day; not the terms of a plan or a note, nor cash on the common stock. */
const DECLARED = /\b(?:declared|approved|announced|authorized|paid|issued|distributed|completed) (?:an? |the |its )?(?:(?!(?:common|preferred|quarterly|pursuant|to|in|of|as|by|or|and)\b)[\w%.-]+ ){0,3}stock dividend\b/i;
/** The names of a split. Only a dated sentence with one of them can say that an undated split is old; a dated issue of "additional shares" cannot. "STRC Stock Dividend: ... dividends on its STRC Stock: ... (USD/Share)" is money on the stock STRC (Strategy). */
const WORDS = /\b(?:stock|share|forward|reverse)[ -]+splits?\b|\bshare consolidation|consolidation of (?:its|the|our|all) (?:[\w-]+ ){0,4}shares|\bshare subdivision|(?:subdivision|sub-division) of (?:its|the|our|all|each) (?:[\w-]+ ){0,4}shares?|(?<!\b(?:common|preferred|preference|class [a-z]) )\bstock dividend(?!: [^;]{0,200}\bdividends on its \w+ stock\b[^;]{0,120}\(USD\/share\))|\bbonus issue|\bads ratio|ratio of (?:its|the|our) (?:american depositary|ads)/i;
/** "Two-for-one split" and "split of its common shares", which need no "stock" before the word. */
const LOOSE = /\b(?:for|to)[ -](?:one|1|\d+)(?:\s*\(\d+\))?[ -]+(?:\w+ )?splits?\b|\bsplits? of (?:its|the|our|all) (?:[\w-]+ ){0,5}(?:shares?|stock|ADSs?)\b/i;
const SPLIT = new RegExp(WORDS.source + '|' + LOOSE.source + '|' + PLAIN.source, 'i');
// Shares as payment; a merger for cash alone does not change the buyer's count.
const MERGER = /exchange ratio|right to receive [^$]{0,80}\b(?:\d[\d.,]*|a number of) (?:[\w().,"'/ -]{0,90} )?(?:shares|common units|ordinary shares)\b|consideration of (?:up to |approximately )?[\d,]+ shares|issued (?:an aggregate of |approximately )?[\d.,]+ (?:million )?(?:shares|common units|units)|stock consideration/i;
const AWARDS = /\b(?:options?|RSUs?|PSUs?|award|plan|committee|preferred)\b/i;   // how awards are converted or a plan is adjusted
const KEEP = new RegExp(SPLIT.source + '|' + MERGER.source, 'i');
// Boilerplate of plans, warrants and notes: what would happen to a contract if there ever were a split; and splits of the preferred stock, which leave the common count alone.
const CONTRACT = /in the event of|subject to (?:customary |appropriate |equitable )?adjust|(?:adjust(?:ed|ment|ments)?|reflect(?:ing)?) (?:for|to reflect|upon|in) (?:any|certain|customary|the event)|any (?:such )?(?:forward |reverse )?(?:stock|share) (?:split|dividend|consolidation)|(?:stock|share) splits?, (?:reverse|stock|share|combination|dividend|recapitali|subdivision|reorgani|consolidation)|(?:stock|share) dividends?, (?:stock|share|recapitali|split)|such as|similar (?:event|transaction|change)|or (?:other )?similar|e\.g\.|dilut(?:ion|ive) adjust|(?:Conversion|Exercise|Strike) (?:Price|Rate|Ratio) (?:will|shall) be (?:\w+ )?(?:adjusted|multiplied|reduced|increased)|^(?![\s\S]*\b(?:common|ordinary)\b)[\s\S]*\bsplits? of (?:the|its|our|all) (?:(?:outstanding|issued|Company's) )*(?:Series [\w-]+ |Class [\w-]+ )?(?:\w+ )?Preferred/i;
const IN_FORCE = /\b(?:amendment|certificate|articles|split|combination|consolidation|subdivision)\b[^.;]{0,80}\beffective\b[^.;]{0,80}?\b((?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2} ?, 20\d\d)/gi;
const DONE = /\b(?:effect(?:ed|ive)|complet|implement|distribut|issued|paid)/i;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const NUMBER = '(?:\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|twenty-five|thirty|forty|fifty|one hundred)(?:\\s*\\(\\d+(?:\\.\\d+)?\\))?';
const RATIO = new RegExp('\\b' + NUMBER + '[- ]?(?:for|to|:)[- ]?' + NUMBER + '\\b', 'i');
const PAST = /retroactive|retrospective|adjusted (?:to|for)|restated|updated to reflect|as adjusted|reflects? the/i;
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

const plusDays = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const MONTH_NAME = '(?:January|February|March|April|May|June|July|August|September|October|November|December)', DAY_NAMED = '(' + MONTH_NAME + ' \\d{1,2} ?,? 20\\d\\d|\\d{1,2} ' + MONTH_NAME + ',? 20\\d\\d|(?:' + MONTH_NAME + ',? )?20\\d\\d)';
/** Every name of a split in a sentence, each of which has to be told as carried out. */
const NAMES = /\b(?:(?:stock|share|forward|reverse)[ -]+)*splits?\b|\b(?:stock|share) (?:consolidation|subdivision|dividend)\b|\bbonus issue\b/gi;
/** Words that keep a day from being the day on which a split was carried out: a plan, a condition, the day of the holders. */
const NOT_DONE = /\b(?:will|would|shall|may|expect\w*|subject|record|if|unless|propos\w*|plan\w*|intend\w*|anticipat\w*|scheduled|holders?|approv\w*|authoriz\w*|announc\w*|to (?:be|effect))\b/i;
const DONE_BEHIND = new RegExp('^(?: \\([^)]{0,60}\\))?(?: of (?:its|the|our|all)?(?: ?[\\w\'.]+){1,8}?)?,? ?(?:(?:which|that) )?(?:(was|were|has been|had been|became) )?(?:legally )?(effected|effective|completed|implemented|consummated|distributed|issued|carried out|took effect|occurred)\\b([^.;\\d]{0,60}?)' + DAY_NAMED, 'i');
const DONE_BEFORE = new RegExp('\\b(?:on|in) ' + DAY_NAMED + '\\)?([^.;\\d]{0,140}?)\\b(?:effected|completed|implemented|carried out|consummated)\\s+(?:an?|the|its|our)\\s+([^;]{0,60})$', 'i');
const DONE_NOW = /^[^.;\d]{0,40}\bhas (?:now )?been (?:effected|completed|implemented)\b(?!(?: \w+){0,4} (?:on|in|as of)\b)/i;
const ON_DAY = new RegExp('^ (?:on|in) ' + DAY_NAMED, 'i'), OF_MONTH = new RegExp('\\b(' + MONTH_NAME + ',? 20\\d\\d) (?:[\\w.-]+ ){0,4}$');
const lastDay = (named) => { const [d] = datesIn(named); if (d) return d; const [, m, y] = /^(?:(\w+),? )?(20\d\d)$/.exec(named) || []; return y ? new Date(Date.UTC(Number(y), m ? MONTHS.indexOf(m.toLowerCase()) + 1 : 12, 0)).toISOString().slice(0, 10) : null; };
/**
 * The splits a sentence tells as carried out, each with its day; a month without a day counts as its last day.
 * @param {string} sentence From splitSentences. @param {string} filed Day of the document: nothing later than that is carried out in it.
 * @returns {{day: string, ratios: number[], all: boolean}|null} The latest day, and whether every split the sentence names is told so; null when none is.
 */
function carriedOut(sentence, filed) {
  const s = own(sentence), days = []; let names = 0;
  for (const m of s.matchAll(NAMES)) {
    const before = s.slice(0, m.index), after = s.slice(m.index + m[0].length); names++;
    const behind = DONE_BEHIND.exec(after), ahead = DONE_BEFORE.exec(before), adjusted = PAST.test(near(sentence)), recent = (adjusted || /\brecent [\w -]{0,20}$/i.test(before)) && ON_DAY.exec(after), ofMonth = adjusted && OF_MONTH.exec(before);
    // "Split, effective November 19" can stand in the announcement of the very day; "became effective" cannot.
    if (behind && !NOT_DONE.test(behind[0].slice(0, -behind[4].length)) && (behind[1] || !/^effective$/i.test(behind[2]) || lastDay(behind[4]) < filed)) days.push(lastDay(behind[4]));
    else if (ahead && !NOT_DONE.test(ahead[2] + ' ' + ahead[3])) days.push(lastDay(ahead[1]));
    else if (recent) days.push(lastDay(recent[1]));
    else if (ofMonth) days.push(lastDay(ofMonth[1]));
    else if (DONE_NOW.test(after)) days.push(filed);
  }
  const done = days.filter((d) => d && d <= filed);
  return done.length ? { day: [...done].sort().pop(), ratios: namedRatios(sentence), all: done.length === names } : null;
}
const OFF = /\b(?:cancell?ed|abandoned|rescinded|withdrew|terminated|(?:determined|decided|elected|resolved) (?:not to (?:proceed with|effect|implement|pursue|pay|carry out)|to (?:cancel|abandon|withdraw|rescind))) (?:(?:any|the|its|our|this|such|approval|of|previously|announced|approved|proposed|planned|contemplated) ){0,6}(?:[\w-]+ ){0,3}?(?:split|consolidation|subdivision|dividend)\b|\b(?:split|consolidation|subdivision|stock dividend)\b[^.;,]{0,60}\b(?:was|were|has been|have been|had been) (?:cancell?ed|abandoned|rescinded|withdrawn|terminated)\b/i;
/** Whether a sentence says that a split was called off; a right to do so, or a case in which it would be, says nothing. */
const calledOff = (sentence) => { const m = OFF.exec(own(sentence)); return !!m && !/\b(?:may|might|could|would|can|right|discretion|if|unless|until|authori[sz]\w*|event|prior to)\b/i.test(own(sentence).slice(Math.max(0, m.index - 120), m.index + m[0].length + 60)); };

/** The splits a document tells as carried out; one told without its ratio takes the only ratio the document names. */
function doneIn(sentences, filed) {
  const named = [...new Set(sentences.flatMap(namedRatios))];
  return sentences.flatMap((s) => { const c = carriedOut(s, filed); return c ? [{ day: c.day, ratios: c.ratios.length ? c.ratios : named.length === 1 ? named : [], same: true }] : []; });
}
const ANNOUNCES = /\b(?:declar|approv|announc|authori[sz]|propos|intend|will|plan|expect)\w*/i, ANOTHER = /\b(?:another|second|further|additional|new)\b[^.;]{0,40}\b(?:split|consolidation|dividend)\b/i;
const sameRatio = (a, b) => Math.abs(a / b - 1) < 0.001;
/** Whether a sentence only tells again of splits that were carried out before the day of the count. `unmoved` says that the counts on both sides of a split are the same. */
function isPast(s, countDay, filed, done, unmoved = () => false) {
  const told = carriedOut(s, filed);
  if (told?.all && told.day < countDay) return !told.ratios.some((r) => unmoved(r, told.day));
  // Decided years ago: no document would tell of it so if it were still to come.
  const days = datesIn(own(s));
  if (filed < '2999' && days.length && days.every((d) => d < plusDays(filed, -730)) && !/\b(?:will|may|expect\w*|intend\w*|not yet)\b/i.test(near(s))) return true;
  // The text of the amendment itself: "Effective as of September 8, 2026 every 7 shares are combined" in the filing that reports the split as effected on that day.
  if (days.length && days.every((d) => d < countDay && done.some((e) => e.same && e.day === d))) return true;
  if (ANOTHER.test(near(s)) || anyDates(own(s), countDay).some((d) => d >= countDay)) return false;
  const ratios = namedRatios(s);
  return done.some((e) => e.day < countDay && (ratios.length ? ratios.every((r) => e.ratios.some((x) => sameRatio(x, r))) : e.same ? PAST.test(near(s)) || !ANNOUNCES.test(near(s)) : e.later));
}

/**
 * Whether a document speaks of a split that a count of the given day cannot contain for certain.
 * @param {string[]} sentences From splitSentences. @param {string} countDay Date of the share count (YYYY-MM-DD).
 * @param {string} [filed] Day of the document. @param {{day: string, ratios: number[], later: boolean}[]} [elsewhere] Splits that other documents of the firm tell as carried out.
 * @returns {{sentence: string, basis: ('date'|'no-date')}|null} The first telling sentence, or null.
 */
function splitAfter(sentences, countDay, filed = '2999-12-31', elsewhere = []) {
  const done = [...doneIn(sentences, filed), ...elsewhere];
  // What speaks for a later split is looked for in the whole sentence, what speaks against it only near its split words.
  const telling = sentences.filter((s) => SPLIT.test(own(s)) && !CONTRACT.test(near(s)) && !calledOff(s) && !isPast(s, countDay, filed, done));
  // A count of the very day of a split may stand before or after it.
  const dated = telling.find((s) => splitDates(s, countDay).some((d) => d > countDay) || (DONE.test(own(s)) && anyDates(own(s), countDay).includes(countDay)));
  if (dated) return { sentence: near(dated), basis: 'date' };
  // Without any date only a sentence that does something counts: a past split is named with its date or as an adjustment.
  const open = telling.find((s) => !datesIn(near(s)).length && (((RATIO.test(own(s)) || PLAIN.test(own(s))) && CHANGE.test(own(s))) || DECLARED.test(own(s))) && !PAST.test(near(s)));
  return open ? { sentence: near(open), basis: 'no-date' } : null;
}

const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen'], TENS = { twenty: 20, 'twenty-five': 25, thirty: 30, forty: 40, fifty: 50, 'one hundred': 100 };
const numberOf = (word) => { const w = word.toLowerCase().replace(/\s*\(.*$/, '').trim(); return TENS[w] || NUMBER_WORDS.indexOf(w) + 1 || Number(w); };
/**
 * The split ratios a sentence names beside its split words, as new shares per old one.
 * @param {string} sentence From splitSentences. @returns {number[]} Such as 2 for "two-for-one" or "100% stock dividend", 0.1 for "one-for-ten", 1.0106 for "0.0106 shares of common stock per share of common stock"; empty for contract wording.
 */
function namedRatios(sentence) {
  const s = own(sentence), at = s.search(SPLIT), out = new Set();
  if (at < 0 || CONTRACT.test(near(sentence))) return [];
  const text = s.slice(Math.max(0, at - 120), at + 200).replace(/ ?- ?(for|to) ?- ?/gi, '-$1-');
  for (const m of text.matchAll(new RegExp('\\b(' + NUMBER + ')(?:[- ]?(?:for|to)[- ]?|:(?!0))(' + NUMBER + ')\\b', 'gi'))) out.add(numberOf(m[1]) / numberOf(m[2]));
  for (const m of text.matchAll(/\b(\d+(?:\.\d+)?) ?(?:%|percent) (?:common |special |ordinary )?(?:stock|share) dividend|(?:stock|share) dividend of (\d+(?:\.\d+)?) ?(?:%|percent)/gi)) out.add(1 + Number(m[1] || m[2]) / 100);
  const paid = PAID_IN.exec(text);
  if (paid && paid[2].toLowerCase() === paid[3].toLowerCase()) out.add(1 + Number(paid[1]));
  return [...out].filter((r) => r > 0 && r !== 1 && Number.isFinite(r));
}
/**
 * Whether the share count itself has changed by a split ratio from one report to the next, in every class both name.
 * @param {number} ratio From namedRatios. @param {Array<Array<{class: string, value: number, day: string}>>} counts The counts of each report.
 * @param {string} [from] Only a change seen in a count of this day or later: an old split does not show that a new one of the same ratio is in the count.
 * @returns {boolean} True when the split is in the count; never for a change of a quarter or less, which new shares or buybacks can make as well.
 */
function inCount(ratio, counts, from = '') {
  if (Math.max(ratio, 1 / ratio) <= 1.25) return false;
  const reports = counts.filter((c) => c.length).sort((a, b) => (a[0].day < b[0].day ? -1 : 1));
  return reports.some((now, i) => {
    const pairs = i && now[0].day >= from ? now.flatMap((c) => reports[i - 1].filter((b) => b.class === c.class && b.value > 0).map((b) => c.value / b.value)) : [];
    // "One-for-ten" and "ten-to-one" name the same consolidation, so both directions count.
    return pairs.length > 0 && [ratio, 1 / ratio].some((r) => pairs.every((p) => Math.abs(p / r - 1) <= 0.12));
  });
}

/** The numbers of shares a document prints for before and after a split: "from approximately 608,527,305 to approximately 121,705,461" (TOP Financial). */
const FROM_TO = /\bfrom (?:approximately )?(\d{1,3}(?:,\d{3})+) (?:(?:[\w ]+ )?shares )?to (?:approximately )?(\d{1,3}(?:,\d{3})+)\b/gi;
const printedChange = (sentences, ratio, counts) => sentences.some((s) => [...own(s).matchAll(FROM_TO)].some((m) => {
  const [from, to] = [m[1], m[2]].map((n) => Number(n.replace(/,/g, '')));
  return Math.abs(to / from / ratio - 1) < 0.01 && counts.some((c) => Math.abs(c.value / to - 1) < 0.001);
}));
/** Shares of the same stock for shares already held; the last group is the stock they are paid on. */
const PAID_IN = /\b(?:stock|share) dividend of (0?\.\d+) (?:of an? )?(?:additional )?shares? of (?:its |the |our )?([\w ]{0,30}?(?:stock|shares?)) (?:per|for (?:each|every)) (?:outstanding )?shares? of (?:its |the |our )?([\w ]{0,30}?(?:stock|shares?))\b/i;
/** Words after which an old count need not be the lower one, or no longer counts the same unit. */
const NOT_ONLY_MORE = /\bdividend (?:of|in|payable in) (?:(?!additional\b)[\w().,'-]+ ){0,4}shares? of (?:[\w'-]+ ){0,5}?(?:class|series) [a-z]\b|\breverse\b[^.;]{0,20}\bsplit|\b(?:share|stock) (?:consolidation|combination)|\b(?:consolidation|combination) of (?:its|the|our|all)\b|\b(?:combined|consolidated) into\b|\bADSs?\b|\bdeposit[ao]ry\b/i;
/**
 * Whether open sentences describe nothing but a split into more shares of the same stock: a ratio above one in every one that names a ratio, and no other sentence
 * that speaks of fewer shares, another unit or a dividend in shares of a named class, which can be another one than that counted (Meta).
 */
function onlyMore(open, countDay) {
  const about = open.filter((s) => SPLIT.test(own(s)) && !CONTRACT.test(near(s))), ratios = about.flatMap(namedRatios);
  return ratios.length > 0 && ratios.every((r) => r > 1) && !about.some((s) => NOT_ONLY_MORE.test(own(s))) && !about.some((s) => DONE.test(own(s)) && anyDates(own(s), countDay).includes(countDay));
}

/**
 * All open corporate actions of one firm after its share count.
 * @param {{countDay: string, asOf: string, covers: object[], documents: object[], filings: object[], older: (object[][]|undefined), notCarriedOut: (object[]|undefined)}} input
 *   covers: cover pages with their split ratios; documents: read documents with the result of splitSentences, also those from before the count: what one of them announces stays
 *   open until a document says that it was carried out before the count or called off, or the count has changed by its ratio;
 *   filings: { form, filed, items, accn }; older: counts of earlier reports; notCarriedOut: the firm's entries of configs/share-events-not-carried-out.json.
 * @returns {Array<{kind: string, day: string, accn: string, text: (string|undefined), oldCountIsLow: (boolean|undefined)}>} Empty when none was found. oldCountIsLow stands at
 *   every event when the filings describe nothing but a split into more shares of the same stock, or a dividend proven not to be issued for now: the count then holds too few shares, never too many.
 */
function actionsAfter({ countDay, asOf, covers, documents, filings, older = [], notCarriedOut = [] }) {
  // A dividend declared in shares that a later filing says are not issued for now: nothing has happened to the count, and nothing is settled.
  const declared = notCarriedOut.filter((e) => e.filed <= asOf), waiting = declared.filter((e) => e.proof.filed <= asOf && asOf <= e.until); let others = 0;
  const out = [], seen = new Set(), add = (kind, day, accn, text) => { if (!seen.has(kind)) { seen.add(kind); out.push({ kind, day, accn, ...(text && { text: text.slice(0, 400) }) }); } };
  const tagged = covers.filter((c) => c.filed <= asOf).flatMap((c) => c.splits.filter((s) => s.day > countDay && s.value !== 1 && s.value > 0 && !/LegalEntity|ConsolidatedEntities|SubsidiarySale|Preferred|Repurchase|BusinessAcquisition/.test(s.where)).map((s) => ({ ...s, accn: c.accn })));
  for (const s of tagged) add('split-ratio-in-report', s.day, s.accn, 'ratio ' + s.value);
  const counts = [...older, ...covers.filter((c) => c.filed <= asOf && c.counts).map((c) => c.counts.map((x) => ({ class: x.class, value: x.value, day: x.asOf })))];
  const today = covers.filter((c) => c.filed <= asOf).flatMap((c) => c.counts || []).filter((x) => x.asOf === countDay), known = documents.filter((d) => d.filed <= asOf), open = [], off = known.filter((d) => d.sentences.some(calledOff)).map((d) => ({ filed: d.filed, ratios: d.sentences.filter(calledOff).flatMap(namedRatios) }));
  const series = counts.filter((c) => c.length).sort((a, b) => (a[0].day < b[0].day ? -1 : 1));
  // Carried out by its words, but the same number of shares before and after it: one of the two is wrong.
  const unmoved = (ratio, day) => { const at = series.findIndex((c) => c[0].day > day); return Math.max(ratio, 1 / ratio) > 1.25 && at > 0 && series[at].some((c) => series[at - 1].some((b) => b.class === c.class && Math.abs(c.value / b.value - 1) <= 0.12)); };
  const done = known.flatMap((d) => doneIn(d.sentences, d.filed).filter((e) => !e.ratios.some((r) => unmoved(r, e.day))).map((e) => ({ ...e, accn: d.accn })));
  for (const d of known) {
    // The day of a split settles what was announced in the year before it; a document of the weeks behind it still tells of the same one.
    const elsewhere = done.filter((e) => e.accn === d.accn || (e.day >= plusDays(d.filed, -30) && e.day <= plusDays(d.filed, 400))).map((e) => ({ ...e, same: e.accn === d.accn, later: e.day >= d.filed }));
    // An announced split is in the count only if the change came after the announcement; an adjusted figure tells of an old one.
    const only = [...new Set(d.sentences.flatMap(namedRatios))], ratiosOf = (s) => (namedRatios(s).length || only.length > 1 ? namedRatios(s) : only);
    const since = (s) => (PAST.test(near(s)) ? '' : [...datesIn(own(s)), ANNOUNCES.test(near(s)) ? d.filed : plusDays(d.filed, -400)].sort()[0]), made = (s) => (r) => inCount(r, counts, since(s)) || printedChange(known.filter((x) => x.accn === d.accn).flatMap((x) => x.sentences), r, today);
    const inside = (s) => d.filed < countDay && ratiosOf(s).length > 0 && ratiosOf(s).every(made(s)) && !anyDates(own(s), countDay).some((x) => x >= countDay);
    const live = d.sentences.filter((s) => !isPast(s, countDay, d.filed, elsewhere, unmoved) && !calledOff(s) && !inside(s)
      && !(SPLIT.test(own(s)) && off.some((o) => o.filed >= d.filed && namedRatios(s).every((r) => !o.ratios.length || o.ratios.some((x) => sameRatio(x, r))))));
    const hit = splitAfter(live, countDay, d.filed, elsewhere), force = d.inForce?.find((day) => day >= countDay);
    if (hit || force) add('split-in-' + d.form.replace(/\/A$/, ''), d.filed, d.accn, hit ? hit.sentence : 'in force from ' + force);
    // A split can be dated in more ways than can be read. A ratio that the count itself has not made is open, whatever the text says about its day.
    const ratio = live.find((s) => namedRatios(s).some((r) => !made(s)(r)));
    if (ratio) add('split-ratio-not-in-count', d.filed, d.accn, near(ratio));
    if ((hit || force || ratio) && !waiting.some((e) => [e.accn, e.proof.accn, ...(e.toldIn || [])].includes(d.accn))) { others++; open.push(...live); }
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
  for (const e of declared) add('split-declared-not-carried-out', e.filed, e.accn, e.what);
  // Sandisk tags its eight-for-one split with 8 and with the 7 additional shares.
  const named = open.flatMap(namedRatios), fits = (s) => named.some((r) => sameRatio(r, s.value) || (s.value >= 1 && sameRatio(r - 1, s.value)));
  if (out.length && out.every((e) => e.kind.startsWith('split-')) && declared.length === waiting.length && (others || tagged.length ? onlyMore(open, countDay) && tagged.every(fits) : true)) for (const e of out) e.oldCountIsLow = true;
  return out;
}

module.exports = { ANNOUNCED_DAYS, plainText, splitSentences, datesIn, carriedOut, splitAfter, namedRatios, inCount, actionsAfter };
