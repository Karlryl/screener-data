'use strict';
/**
 * lib/sec-share-events.js: corporate actions after the date of a share count, read from the filings themselves (W17 step 5b, shadow).
 *
 * Three signs, each from SEC: a split ratio in the XBRL of a report, dated after the count; the words of an 8-K or 6-K; and 8-K items
 * that name a completed merger or a change in control. A sign empties the market value; whether the count already includes the
 * action is not guessed. Announced but not yet effective splits are therefore held back too.
 */
const SPLIT = /\b(?:stock|share|forward|reverse)[ -]+splits?\b|\bshare consolidation|consolidation of (?:its|the|our|all) (?:[\w-]+ ){0,4}shares|\bshare subdivision|(?:subdivision|sub-division) of (?:its|the|our|all|each) (?:[\w-]+ ){0,4}shares?|(?<!\b(?:common|preferred|preference|class [a-z]) )\bstock dividend|\bbonus issue|\bads ratio|ratio of (?:its|the|our) (?:american depositary|ads)/i;
// Shares as payment; a merger for cash alone does not change the buyer's count.
const MERGER = /exchange ratio|right to receive [^$]{0,80}\b(?:\d[\d.,]*|a number of) (?:[\w().,"'/ -]{0,90} )?(?:shares|common units|ordinary shares)\b|consideration of (?:up to |approximately )?[\d,]+ shares|issued (?:an aggregate of |approximately )?[\d.,]+ (?:million )?(?:shares|common units|units)|stock consideration/i;
const AWARDS = /\b(?:options?|RSUs?|PSUs?|award|plan|committee|preferred)\b/i;   // how awards are converted or a plan is adjusted
const KEEP = new RegExp(SPLIT.source + '|' + MERGER.source, 'i');
// Boilerplate of plans, warrants and notes: what would happen to a contract if there ever were a split.
const CONTRACT = /in the event of|subject to (?:customary |appropriate |equitable )?adjust|(?:adjust(?:ed|ment|ments)?|reflect(?:ing)?) (?:for|to reflect|upon|in) (?:any|certain|customary|the event)|any (?:such )?(?:forward |reverse )?(?:stock|share) (?:split|dividend|consolidation)|(?:stock|share) splits?, (?:reverse|stock|share|combination|dividend|recapitali|subdivision|reorgani|consolidation)|(?:stock|share) dividends?, (?:stock|share|recapitali|split)|such as|similar (?:event|transaction|change)|or (?:other )?similar|e\.g\.|dilut(?:ion|ive) adjust/i;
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

/** The part of a sentence around its split or merger words: what else a long sentence says must not speak against them. */
const near = (s) => { const at = s.search(SPLIT) >= 0 ? s.search(SPLIT) : s.search(KEEP); return s.slice(Math.max(0, at - 220), Math.max(0, at) + 320).trim(); };
/**
 * The sentences of a filing document that name a split, a ratio change or shares issued in a merger.
 * @param {string} text From plainText.
 * @returns {{sentences: string[], length: number}} Every such sentence in full, and the length of the text read.
 */
function splitSentences(text) {
  const sentences = [...new Set(text.split(/(?<=[.;!?])\s+(?=[A-Z("])|\s[\u2022\u25cf\u25aa]\s/).filter((s) => KEEP.test(s)).map((s) => s.trim()))];
  return { sentences, length: text.length };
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
 * The dates of a sentence that can say when its split takes effect: those near the split words, and any other of the year after the count that stands
 * behind a word for it. A table without full stops is one long "sentence", and notes name the day they fall due years later.
 */
const TAKES_EFFECT = /\b(?:effective|effect|distribut\w*|payable|paid|begin\w*|commenc\w*|trad(?:e|ing)|implement\w*|occur\w*|complet\w*|consummat\w*|issu(?:ed|able))\b(?! (?:tax|interest|income|rate))/i;
const splitDates = (s, countDay) => { const year = new Date(Date.parse(countDay) + 365 * 86400000).toISOString().slice(0, 10); return [...datesIn(near(s)), ...s.split(/(?<=\b20\d\d\b)/).filter((part) => TAKES_EFFECT.test(part.slice(-120))).flatMap((part) => datesIn(part.slice(-120))).filter((d) => d <= year)]; };
/**
 * Whether a document speaks of a split that a count of the given day cannot contain for certain.
 * @param {string[]} sentences From splitSentences. @param {string} countDay Date of the share count (YYYY-MM-DD).
 * @returns {{sentence: string, basis: ('date'|'no-date')}|null} The first telling sentence, or null.
 */
function splitAfter(sentences, countDay) {
  // What speaks for a later split is looked for in the whole sentence, what speaks against it only near its split words.
  const own = sentences.filter((s) => SPLIT.test(s) && !CONTRACT.test(near(s)) && (RATIO.test(s) || CHANGE.test(s)));
  const dated = own.find((s) => splitDates(s, countDay).some((d) => d > countDay));
  if (dated) return { sentence: near(dated), basis: 'date' };
  // Without any date only a sentence that does something counts: a past split is named with its date or as an adjustment.
  // A report that dates its split to the weeks before the count has only repeated it (Monster: issued on 10 August, count of 30 October).
  const recent = new Date(Date.parse(countDay) - 200 * 86400000).toISOString().slice(0, 10);
  if (sentences.some((s) => SPLIT.test(s) && !CONTRACT.test(near(s)) && datesIn(near(s)).some((d) => d >= recent && d <= countDay))) return null;
  const open = own.find((s) => !datesIn(near(s)).length && RATIO.test(s) && CHANGE.test(s) && !PAST.test(near(s)));
  return open ? { sentence: near(open), basis: 'no-date' } : null;
}

/**
 * All open corporate actions of one firm after its share count.
 * @param {{countDay: string, asOf: string, covers: object[], documents: object[], filings: object[]}} input
 *   covers: cover pages with their split ratios; documents: read documents with sentences, also those of the ANNOUNCED_DAYS before the count, whose
 *   split counts when it is dated after the count; filings: { form, filed, items, accn }.
 * @returns {Array<{kind: string, day: string, accn: string, text: (string|undefined)}>} Empty when none was found.
 */
function actionsAfter({ countDay, asOf, covers, documents, filings }) {
  const out = [], seen = new Set(), add = (kind, day, accn, text) => { if (!seen.has(kind)) { seen.add(kind); out.push({ kind, day, accn, ...(text && { text: text.slice(0, 400) }) }); } };
  for (const c of covers) if (c.filed <= asOf) for (const s of c.splits)
    if (s.day > countDay && s.value !== 1 && s.value > 0 && !/LegalEntity|ConsolidatedEntities|SubsidiarySale|Preferred|Repurchase|BusinessAcquisition/.test(s.where)) add('split-ratio-in-report', s.day, c.accn, 'ratio ' + s.value);
  for (const d of documents) {
    if (d.filed > asOf) continue;
    const hit = splitAfter(d.sentences, countDay);
    if (hit && (d.filed >= countDay || hit.basis === 'date')) add('split-in-' + d.form.replace(/\/A$/, ''), d.filed, d.accn, hit.sentence);
    const paid = d.filed >= countDay && /\b2\.01\b/.test(d.items || '') && d.sentences.find((s) => MERGER.test(s) && !AWARDS.test(near(s)));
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

module.exports = { ANNOUNCED_DAYS, plainText, splitSentences, datesIn, splitAfter, actionsAfter };
