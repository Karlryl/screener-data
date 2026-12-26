'use strict';
/**
 * lib/sec-share-events.js: corporate actions after the date of a share count, read from the filings themselves (W17 step 5b, shadow).
 *
 * Three signs, each from SEC: a split ratio in the XBRL of a report, dated after the count; the words of an 8-K or 6-K; and 8-K items
 * that name a completed merger or a change in control. A sign empties the market value; whether the count already includes the
 * action is not guessed. Announced but not yet effective splits are therefore held back too. Only a split whose ratio and effective day are
 * filed is settled (settledSplit).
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
 * @returns {{sentences: string[], more: number, length: number}} At most 60 sentences of at most 540 characters, how many were left out, and the length of the text read.
 */
function splitSentences(text) {
  const all = [...new Set(text.split(/(?<=[.;!?])\s+(?=[A-Z("])|\s[\u2022\u25cf\u25aa]\s/).filter((s) => KEEP.test(s)).map((s) => { const at = s.search(SPLIT) >= 0 ? s.search(SPLIT) : s.search(KEEP); return s.slice(Math.max(0, at - 220), at + 320).trim(); }))];
  return { sentences: all.slice(0, 60), more: Math.max(0, all.length - 60), length: text.length };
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
 * Whether a document speaks of a split that a count of the given day cannot contain for certain.
 * @param {string[]} sentences From splitSentences. @param {string} countDay Date of the share count (YYYY-MM-DD).
 * @returns {{sentence: string, basis: ('date'|'no-date')}|null} The first telling sentence, or null.
 */
function splitAfter(sentences, countDay) {
  const own = sentences.filter((s) => SPLIT.test(s) && !CONTRACT.test(s) && (RATIO.test(s) || CHANGE.test(s)));
  const dated = own.find((s) => datesIn(s).some((d) => d > countDay));
  if (dated) return { sentence: dated, basis: 'date' };
  // Without any date only a sentence that does something counts: a past split is named with its date or as an adjustment.
  // A report that dates its split to the weeks before the count has only repeated it (Monster: issued on 10 August, count of 30 October).
  const recent = new Date(Date.parse(countDay) - 200 * 86400000).toISOString().slice(0, 10);
  if (sentences.some((s) => SPLIT.test(s) && !CONTRACT.test(s) && datesIn(s).some((d) => d >= recent && d <= countDay))) return null;
  const open = own.find((s) => !datesIn(s).length && RATIO.test(s) && CHANGE.test(s) && !PAST.test(s));
  return open ? { sentence: open, basis: 'no-date' } : null;
}

/**
 * All open corporate actions of one firm after its share count.
 * @param {{countDay: string, asOf: string, covers: object[], documents: object[], filings: object[]}} input
 *   covers: cover pages with their split ratios; documents: read documents with sentences and, where read, the result of splitFacts; filings: { form, filed, items, accn }.
 * @returns {Array<{kind: string, day: string, accn: string, text: (string|undefined)}>} Empty when none was found.
 */
function actionsAfter({ countDay, asOf, covers, documents, filings }) {
  const out = [], seen = new Set(), add = (kind, day, accn, text) => { if (!seen.has(kind)) { seen.add(kind); out.push({ kind, day, accn, ...(text && { text: text.slice(0, 400) }) }); } };
  for (const c of covers) if (c.filed <= asOf) for (const s of c.splits)
    if (s.day > countDay && s.value !== 1 && s.value > 0 && !/LegalEntity|ConsolidatedEntities|SubsidiarySale|Preferred|Repurchase|BusinessAcquisition/.test(s.where)) add('split-ratio-in-report', s.day, c.accn, 'ratio ' + s.value);
  for (const d of documents) {
    if (d.filed > asOf || d.filed < countDay) continue;
    const hit = splitAfter(d.sentences, countDay);
    // The report that a split is in force counts by itself: its sentence speaks of the "Restated Certificate", which reads like an adjustment.
    if (hit || d.effective > countDay) add('split-in-' + d.form.replace(/\/A$/, ''), d.filed, d.accn, hit?.sentence || 'in force from ' + d.effective);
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

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, 'twenty-five': 25, thirty: 30, forty: 40, fifty: 50, 'one hundred': 100 };
const SPLIT_RATIO = new RegExp('\\b(' + NUMBER + ')[- ]?(?:for|to|:)[- ]?(' + NUMBER + ')\\b(?=[^.;]{0,40}\\bsplit)', 'gi');
/** The same split told by what is added: "seven additional shares for each share held" is eight for one. */
const ADDED = new RegExp('\\b(' + NUMBER + ') additional shares?\\b[^.;]{0,40}\\bfor (?:each|every) share', 'gi');
const amountOf = (words) => { const w = words.toLowerCase().replace(/\s*\(.*$/, ''); return WORDS[w] ?? Number(w); };
/** The amendment or the split itself, in the past tense; "will become effective" is a plan. The hour stands between the words and the day. */
const IN_FORCE = /\b(?:amendment|split)\b[^.;]{0,30}\bbecame effective\b(?:[ap]\.m\.|[^.;]){0,60}?\bon ([A-Z][a-z]+ \d{1,2}, 20\d\d)/gi;

/**
 * What one document says of a split of the firm's own shares: every ratio it names, and the day from which the split is in force.
 * @param {string} text From plainText.
 * @returns {{ratios: number[], added: number[], effective: (string|null)}} ratios are new shares per old one, added the further shares per old one.
 *   effective only where the document says that it filed the change of the charter to effect the split and that this became effective on one day;
 *   null for a plan, a proposal or two days.
 */
function splitFacts(text) {
  const ratios = [...new Set([...text.matchAll(SPLIT_RATIO)].map((m) => amountOf(m[1]) / amountOf(m[2])))].filter((k) => Number.isFinite(k) && k > 0);
  const days = [...new Set([...text.matchAll(IN_FORCE)].flatMap((m) => datesIn(m[1])))];
  const added = [...new Set([...text.matchAll(ADDED)].map((m) => amountOf(m[1])))];
  return { ratios, added, effective: days.length === 1 && /\bto effect (?:the|a|an) [^.;]{0,60}\bsplit\b/i.test(text) ? days[0] : null };
}

/**
 * The one split after a share count that the filings settle, so that count times ratio is the count of today. Settled means: an 8-K says from which
 * day the split is in force; the count was filed before that day; every ratio named after the count, in the text and in the XBRL of a report, is
 * the same (a tag may give the added shares instead, where a text names them); it is a forward split, because a reverse one pays out fractions;
 * and nothing but this split is open.
 * @param {{cover: object, asOf: string, covers: object[], documents: object[], events: object[]}} input cover: the filing with the count; covers and
 *   documents as for actionsAfter, a document with the result of splitFacts; events: result of actionsAfter.
 * @returns {{factor: number, effective: string, accn: string, filed: string}|null} null leaves the events open.
 */
function settledSplit({ cover, asOf, covers, documents, events }) {
  if (!events.length || events.some((e) => !/^split-/.test(e.kind))) return null;
  const after = documents.filter((d) => d.filed >= cover.asOf && d.filed <= asOf), proofs = after.filter((d) => /^8-K/.test(d.form) && d.effective && d.effective > cover.asOf && d.effective <= d.filed);
  if (new Set(proofs.map((d) => d.effective)).size !== 1 || cover.filed >= proofs[0].effective) return null;
  const tagged = covers.filter((c) => c.filed <= asOf).flatMap((c) => c.splits).filter((s) => s.day > cover.asOf && s.value > 0 && s.value !== 1).map((s) => s.value);
  const added = new Set(after.flatMap((d) => d.added || [])), named = new Set(after.flatMap((d) => d.ratios || [])), [factor] = named;
  const agree = named.size === 1 && factor > 1 && [...added].every((n) => n + 1 === factor) && tagged.every((v) => v === factor || (added.has(v) && v + 1 === factor));
  return agree && proofs.some((d) => d.ratios?.length) ? { factor, effective: proofs[0].effective, accn: proofs[0].accn, filed: proofs[0].filed } : null;
}

module.exports = { splitFacts, settledSplit, plainText, splitSentences, datesIn, splitAfter, actionsAfter };
