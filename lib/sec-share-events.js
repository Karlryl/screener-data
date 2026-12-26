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
const WORDS = /\b(?:stock|share|forward|reverse)[ -]+splits?\b|\bshare consolidation|consolidation of (?:its|the|our|all) (?:[\w-]+ ){0,4}shares|\bshare subdivision|(?:subdivision|sub-division) of (?:its|the|our|all|each) (?:[\w-]+ ){0,4}shares?|(?<!\b(?:common|preferred|preference|class [a-z]) )\bstock dividend|\bbonus issue|\bads ratio|ratio of (?:its|the|our) (?:american depositary|ads)/i;
const SPLIT = new RegExp(WORDS.source + '|' + PLAIN.source, 'i');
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
const CHANGE = /approv|declar|effect|announc|complet|implement|distribut|propos|consummat|authori[sz]|will|expect/i;

/**
 * The words of a filing document without its markup.
 * @param {string} html Document as filed. @returns {string} One line of text.
 */
function plainText(html) {
  return String(html || '').replace(/<(script|style|ix:header)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&(?:ldquo|rdquo|quot);|[\u201c\u201d]/g, '"').replace(/&(?:rsquo|lsquo|apos);|[\u2018\u2019]/g, "'").replace(/&[mn]dash;|[\u2010-\u2015]/g, '-').replace(/[\s\u00a0\u200b]+/g, ' ').trim();
}

/**
 * The sentences of a filing document that name a split, a ratio change or shares issued in a merger.
 * @param {string} text From plainText.
 * @returns {{sentences: string[], more: number, length: number, inForce: string[]}} At most 60 sentences of at most 540 characters, how many were left out, the length of the text read, and daysInForce.
 */
function splitSentences(text) {
  const all = [...new Set(text.split(/(?<=[.;!?])\s+(?=[A-Z("])|\s[\u2022\u25cf\u25aa]\s/).filter((s) => KEEP.test(s)).map((s) => { const at = s.search(SPLIT) >= 0 ? s.search(SPLIT) : s.search(KEEP); return s.slice(Math.max(0, at - 220), at + 320).trim(); }))];
  return { sentences: all.slice(0, 60), more: Math.max(0, all.length - 60), length: text.length, inForce: daysInForce(text) };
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
  const own = sentences.filter((s) => SPLIT.test(s) && !CONTRACT.test(s) && (RATIO.test(s) || CHANGE.test(s) || DECLARED.test(s)));
  const dated = own.find((s) => datesIn(s).some((d) => d > countDay || (d === countDay && DONE.test(s)))); // a count of the very day may stand before or after the split
  if (dated) return { sentence: dated, basis: 'date' };
  // Without any date only a sentence that does something counts: a past split is named with its date or as an adjustment.
  // A report that dates its split to the weeks before the count has only repeated it (Monster: issued on 10 August, count of 30 October).
  const recent = new Date(Date.parse(countDay) - 200 * 86400000).toISOString().slice(0, 10);
  if (sentences.some((s) => SPLIT.test(s) && !CONTRACT.test(s) && datesIn(s).some((d) => d >= recent && d <= countDay))) return null;
  const open = own.find((s) => !datesIn(s).length && (((RATIO.test(s) || PLAIN.test(s)) && CHANGE.test(s)) || DECLARED.test(s)) && !PAST.test(s));
  return open ? { sentence: open, basis: 'no-date' } : null;
}

/**
 * All open corporate actions of one firm after its share count.
 * @param {{countDay: string, asOf: string, covers: object[], documents: object[], filings: object[]}} input
 *   covers: cover pages with their split ratios; documents: read documents with the result of splitSentences; filings: { form, filed, items, accn }.
 * @returns {Array<{kind: string, day: string, accn: string, text: (string|undefined)}>} Empty when none was found.
 */
function actionsAfter({ countDay, asOf, covers, documents, filings }) {
  const out = [], seen = new Set(), add = (kind, day, accn, text) => { if (!seen.has(kind)) { seen.add(kind); out.push({ kind, day, accn, ...(text && { text: text.slice(0, 400) }) }); } };
  for (const c of covers) if (c.filed <= asOf) for (const s of c.splits)
    if (s.day > countDay && s.value !== 1 && s.value > 0 && !/LegalEntity|ConsolidatedEntities|SubsidiarySale|Preferred|Repurchase|BusinessAcquisition/.test(s.where)) add('split-ratio-in-report', s.day, c.accn, 'ratio ' + s.value);
  for (const d of documents) {
    if (d.filed > asOf || d.filed < countDay) continue;
    const hit = splitAfter(d.sentences, countDay);
    const force = d.inForce?.find((day) => day >= countDay);
    if (hit || force) add('split-in-' + d.form.replace(/\/A$/, ''), d.filed, d.accn, hit?.sentence || 'in force from ' + force);
    const paid = /\b2\.01\b/.test(d.items || '') && d.sentences.find((s) => MERGER.test(s) && !AWARDS.test(s));
    if (paid) add('merger-completed-with-shares', d.filed, d.accn, paid);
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

module.exports = { plainText, splitSentences, datesIn, splitAfter, actionsAfter };
