'use strict';
/**
 * lib/sec-cover-own-shares.js: whether the share count printed on a filing cover holds shares of the company itself (W17 b4, shadow).
 *
 * The bulk data carry the number only, so the sentence on the cover decides. Pure functions; the filing text is data.
 * A number is deducted only when the sentence ties it to exactly that count. What the sentence does not settle is `unclear`.
 */
const { plainText } = require('./sec-share-events.js');
const { classesNamed, classLetter } = require('./sec-official-shares.js');

const BEFORE = 250, AFTER = 350;                    // an own-shares clause mostly follows its count
const SCALE = { thousand: 1e3, million: 1e6, billion: 1e9 };
const NUMBER = /(?<![\d.,$])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?![\d])(?:\s*(thousand|million|billion)\b)?/gi;
// Wording that speaks of shares which may be the company's own. "Department of the Treasury" is not one of them.
const OWN = new RegExp([
  '(?<!department of the |united states |u\\.s\\. )\\btreasury\\b(?! (?:department|regulation|bill|note|securit))',
  'for the account of,? (?:the )?(?:registrant|company|corporation|issuer)', 'repurchas', 're-?acquired', 'bought back', 'buy-?back',
  '\\b(?:held|owned) (?:by|in|for) (?:the )?(?:registrant|company|corporation|issuer|bank|partnership|us\\b|itself)(?!\x27)',
  '\\b(?:held|owned) (?:by|in|for) [^.;]{0,80}?(?:subsidiar|\\btrusts?\\b|\\bplans?\\b|\\besop\\b)',
  'subsidiar(?:y|ies)[^.;]{0,40}?\\b(?:holds?|held|owns?|owned)\\b',
  'employee (?:stock|share|benefit)[^.;]{0,40}?(?:plan|trust)', 'rabbi trust', '\\besop\\b', '\\bown (?:common )?(?:shares|stock)\\b',
].join('|'), 'i');
// Held by someone who is not the company as such: only the word treasury settles that they count as own shares.
const OTHER_HOLDER = /subsidiar|trust|\bplans?\b|\besop\b/i;
const EXCLUDE = /\b(?:excluding|excluded|excludes?|exclusive of|net of|not including|does not include|do not include|not inclusive of|without (?:including|giving effect to)|after deducting|issued less)\b((?:[^.]|\.(?!\s)){0,320})/gi;                  // a decimal point ends no sentence
const EXCLUDE_AFTER = /(?:treasury (?:shares|stock)|(?:shares|stock) (?:held )?in (?:the )?treasury|held by the (?:registrant|company|corporation))[^.;]{0,60}?\b(?:(?:are|is|have been|has been|were) (?:not included|excluded))\b/i;
const INCLUDE = /(?<!\bnot )\b(?:includ(?:es|ing|e)|inclusive of|of which)\b|\d[\d,]* of which\b/gi;
const INCLUDE_NUMBER = /^(?:includ(?:es|ing|e)|inclusive of|of which),?:?\s*(?:a total of |an aggregate of )?(\d{1,3}(?:,\d{3})+|\d+)\s+(?!(?:thousand|million|billion)\b)([^.;()\d]{0,120})/i;
const NUMBER_OF_WHICH = /^(\d{1,3}(?:,\d{3})+) of which\s+((?:are |were |is )?[^.;()\d]{0,120})/i;

/**
 * The visible text of a filing document or of its beginning. Inline tags are removed without a space, because filers split
 * numbers across them; a block that is still open at the end (hidden XBRL header, style, comment, tag) is cut off.
 * @param {string} html Start of the document.
 * @returns {string} Text with single spaces.
 */
function coverText(html) {
  let text = String(html || '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|ix:header)\b[\s\S]*?<\/\1>/gi, ' ');
  const open = text.search(/<!--|<(?:script|style|ix:header)\b/i);
  if (open >= 0) text = text.slice(0, open);
  return plainText(text.replace(/<[^>]*$/, '').replace(/<\/?(?:span|font|b|i|u|em|strong|a|ix:[\w.-]+)(?=[\s/>])[^>]*>/gi, ''));
}

/**
 * Every place where a count is printed: with or without thousands separators, or rounded in thousands, millions or billions.
 * @param {string} text Text of the cover. @param {number} value Count as filed.
 * @returns {{at: number, end: number}[]} Positions in the text.
 */
function findCount(text, value) {
  const out = [], inUnits = /\bin (thousands|millions)\b/i.exec(text);
  for (const m of String(text || '').matchAll(NUMBER)) {
    const printed = Number(m[1].replace(/,/g, '') + (m[2] || '')), unit = m[3] ? SCALE[m[3].toLowerCase()] : 1;
    const half = m[3] ? unit / 2 / 10 ** (m[2] ? m[2].length - 1 : 0) : 0;
    const table = inUnits && !m[3] && m[1].includes(',') && printed * SCALE[inUnits[1].toLowerCase().slice(0, -1)] === value;
    if (Math.abs(printed * unit - value) <= half || table) out.push({ at: m.index, end: m.index + m[0].length });
  }
  return out;
}

/**
 * The text around one count, at most 600 characters; the place beside a word for shares wins over a bare equal number.
 * @param {string} text Text of the cover. @param {number} value Count as filed.
 * @returns {string|null} Passage, null when the count is not printed.
 */
function passageOf(text, value) {
  const passages = findCount(text, value).map((hit) => text.slice(Math.max(0, hit.at - BEFORE), hit.at + AFTER));
  return passages.find((p) => /\b(?:shares?|stock|outstanding|units?)\b/i.test(p)) ?? passages[0] ?? null;
}

/** Sentences with their start position; abbreviations do not end one, and "This number excludes ..." belongs to the one before. */
function sentences(text) {
  const cuts = [0];
  for (const m of text.matchAll(/(?<!\b(?:No|Inc|Co|Corp|Ltd|U\.S|L\.P|approx|St|Jan|Feb|Mar|Apr|Aug|Sept|Sep|Oct|Nov|Dec)\.)(?<=[.!?])\s+(?=[A-Z(*"'\u2022\u2610\u2612]|\d{1,3} [A-Z])(?!(?:This|Such|The) (?:number|amount|figure|total)\b)/g)) cuts.push(m.index + m[0].length);
  return cuts.map((from, i) => ({ from, text: text.slice(from, cuts[i + 1] ?? text.length) }));
}

/** The "includes N own shares" clauses of one sentence; `number` is null when the clause names no exact number of own shares. */
function includeClauses(sentence) {
  const out = [];
  for (const m of sentence.matchAll(INCLUDE)) {
    const rest = sentence.slice(m.index), read = INCLUDE_NUMBER.exec(rest), ofWhich = NUMBER_OF_WHICH.exec(rest);
    const tail = read ? read[2] : ofWhich ? ofWhich[2] : rest.slice(0, 160);
    if (!OWN.test(tail)) continue;
    const settled = !OTHER_HOLDER.test(tail) || /treasury/i.test(tail);
    const number = !settled ? null : read ? Number(read[1].replace(/,/g, '')) : ofWhich ? Number(ofWhich[1].replace(/,/g, '')) : null;
    out.push({ at: m.index, number });
  }
  return out;
}

/** Whether the sentence says that the count is without own shares. */
function saysExcluded(sentence) {
  return EXCLUDE_AFTER.test(sentence) || [...sentence.matchAll(EXCLUDE)].some((m) => OWN.test(m[1]));
}

/**
 * What the cover says about own shares, for every class count in one passage.
 * @param {string|null} passage Printed text around the counts. @param {{class: string, value: number}[]} counts Counts as filed.
 * @returns {{class: string, state: ('none'|'included'|'excluded'|'unclear'|'not-found'), number?: number}[]} One entry per count;
 *   `number` is the own shares to deduct and stands only beside `included`.
 */
function ownSharesOf(passage, counts) {
  const text = String(passage || '').replace(/\s+/g, ' '), places = counts.map((c) => findCount(text, c.value));
  const parts = sentences(text), within = (part, hit) => hit.at >= part.from && hit.at < part.from + part.text.length;
  const read = (i) => {
    const state = (name, extra = {}) => ({ class: counts[i].class, state: name, ...extra });
    if (!places[i].length) return state('not-found');
    // A passage that breaks off inside the count's sentence after "including" or "excluding" may have lost the words that matter.
    const cut = parts[parts.length - 1], open = !/[.!?]["')]?\s*$/.test(cut.text) && places[i].some((hit) => within(cut, hit) && /\b(?:includ|exclud)[^)]*$/i.test(cut.text.slice(hit.end - cut.from)));
    if (!OWN.test(text)) return state(open ? 'unclear' : 'none');
    // The count may stand twice; the sentence that speaks of own shares decides.
    const part = parts.find((p) => OWN.test(p.text) && places[i].some((hit) => within(p, hit)));
    // Every sentence on own shares names another count of the firm: the wording is tied there, not here.
    if (!part) return state(parts.filter((p) => OWN.test(p.text)).every((p) => places.some((hits, j) => j !== i && hits.some((hit) => within(p, hit)))) && places[i].length ? 'none' : 'unclear');
    const clauses = includeClauses(part.text), excluded = saysExcluded(part.text);
    // A count that is the sum of two other numbers of the sentence is the total with those shares ("15, excluding 2, or 17 in the aggregate").
    const others = [...part.text.matchAll(NUMBER)].map((m) => Number(m[1].replace(/,/g, ''))).filter((n) => n > 0 && n !== counts[i].value);
    if (excluded) return clauses.length || others.some((a, x) => others.some((b, y) => x < y && a + b === counts[i].value)) ? state('unclear') : state('excluded');
    if (!clauses.length || /\brespectively\b/i.test(part.text)) return state('unclear');
    // Every count of this sentence, in printed order: a clause belongs to the last count before it.
    const here = counts.map((_, j) => places[j].filter((hit) => within(part, hit)).map((hit) => ({ j, at: hit.at - part.from, end: hit.end - part.from }))[0]).filter(Boolean).sort((a, b) => a.at - b.at);
    const owner = (clause) => here.filter((hit) => hit.end <= clause.at).pop();
    const owned = clauses.map((clause) => ({ ...clause, hit: owner(clause) }));
    if (owned.some((c) => !c.hit || [...part.text.slice(c.hit.end, c.at).matchAll(NUMBER)].some((m) => m[1].includes(',')))) return state('unclear');
    const mine = owned.filter((c) => c.hit.j === i);
    // Behind the last of several counts a clause may speak of all of them, unless an earlier count has its own.
    if (here.length > 1 && owned.every((c) => c.hit === here[here.length - 1])) return state('unclear');
    if (!mine.length) return state('none');
    const number = mine[0].number;
    return mine.length === 1 && Number.isSafeInteger(number) && number > 0 && number < counts[i].value ? state('included', { number }) : state('unclear');
  };
  return counts.map((_, i) => read(i));
}

/**
 * A new official-share record with the cover's own shares taken into account; the input is not modified.
 * `included` lowers the count of its class (the printed count and the deduction stay beside it) and recomputes a full value
 * from class counts and class prices. `unclear` and `not-found` empty the value with a reason that allows no lower bound.
 * @param {object} record officialMarketValue result with `classes`. @param {{class: string, state: string, number?: number}[]} own
 *   One entry per class of the record; a class without one counts as `not-found`.
 * @returns {object} Record for sizeEvidence.
 */
function applyOwnShares(record, own) {
  const byClass = new Map(own.map((row) => [row.class, row]));
  const found = (record.classes || []).map((row) => byClass.get(row.class) || { class: row.class, state: 'not-found' });
  const open = !found.length || found.some((row) => row.state === 'not-found') ? 'cover-passage-not-found' : found.some((row) => row.state === 'unclear') ? 'own-shares-unclear' : null;
  if (open) return { ...record, value: null, reason: open, estimate: undefined };
  if (!found.some((row) => row.state === 'included')) return record;
  const classes = record.classes.map((row, i) => (found[i].state === 'included' ? { ...row, value: row.value - found[i].number, printedCount: row.value, ownShares: found[i].number } : row));
  const sum = () => classes.reduce((total, row) => total + row.value * row.price, 0);
  return { ...record, classes, ...(Number.isFinite(record.value) && { value: sum() }), ...(Number.isFinite(record.estimate) && { estimate: sum() }) };
}

const LARGE = /(?<![\d.,$])\d{1,3}(?:,\d{3})+(?!\d)/g;
/** Words in the clause of a count that give it another meaning than the shares of one class: parts of another kind, shares yet to come, receipts. */
const OTHER_MEANING = /\binclud|\bexclud|\bof which\b|\btreasury\b|\bexchangeable\b|\bissuable\b|\bunderlying\b|\bconver(?:t|s)|\bgiving effect\b|\bdeposit[ao]ry\b|\bADSs?\b/i;
/** The words between a count and a class that belong to it: "shares of the registrant's Class A". A new label ("Number of shares of ... Class C 79,936,866") begins the next row instead. */
const TIED = /^\s*(?:(?:outstanding|issued|and|shares?|units?)\s+)*of\s(?!.*\b(?:and|or|no|plus)\b)[^,;\d]*$/;

/** Two words or more in capitals behind a label with its number open the next part of the page ("...: 212,157,176 INFORMATION CONCERNING FORWARD-LOOKING STATEMENTS", Aon), unless they speak of the shares. */
const nextPart = (after) => { const m = /^\s+[A-Z]{4,}(?: [A-Z-]{3,})+(?= )/.exec(after); return !!m && !OTHER_MEANING.test(m[0]) && !/\b(?:shares?|stock|units?|class|series)\b/i.test(m[0]); };

/** What stands beside a count: from the count or the sentence start before it to the next count or the sentence end. `previous` says that another count stands before it in the sentence. */
function clauseOf(text, hit) {
  let from = 0, to = text.length;
  for (const m of text.matchAll(LARGE)) { if (m.index + m[0].length <= hit.at) from = m.index + m[0].length; if (m.index >= hit.end) { to = m.index; break; } }
  const left = text.slice(from, hit.at), cut = [...left.matchAll(/(?:(?<!\b(?:No|Inc|Co|Corp|Ltd|U\.S|L\.P)\.)(?<=[.;?!])|[\u2610\u2612\u2611\u25a1\u25a0\u2b1c])\s+(?=[A-Z("\d])/g)].map((m) => m.index + m[0].length).pop() ?? 0;
  const END = /(?<!\b(?:Inc|Co|Corp|Ltd|U\.S|L\.P)\.)(?<=[.;])\s+(?=[A-Z0-9("])/, sentence = text.slice(hit.end).split(END)[0], after = sentence.slice(0, to - hit.end);
  // "53,925,016 and 1,872,829, respectively": which number belongs to which class is told by their order alone.
  const inOrder = /\brespectively\b/i.test(sentence) || (to < text.length && /^[\s,]*(?:and\s*)?$/i.test(after)) || (from > 0 && /^[\s,]*(?:and\s*)?$/i.test(left));
  return { before: left.slice(cut), after, previous: from > 0 && !cut, inOrder };
}

/**
 * The class that the cover names beside a printed count. Read is only what ties one class to this number; everything else stays open.
 * @param {?string} passage Printed text around the count. @param {number} value Count as filed.
 * @returns {{named: ?string, why: string}} The class ("A", "B1", "Series A"); an empty string where the count is one of shares and no class is named; null where the words do not settle it.
 */
function classBeside(passage, value) {
  const text = String(passage || '').replace(/\s+/g, ' ');
  const read = (hit) => {
    const { before, after: behind, previous, inOrder } = clauseOf(text, hit), left = classesNamed(before), after = left.size && /:\s*$/.test(before) && nextPart(behind) ? '' : behind, right = classesNamed(after), open = (why) => ({ named: null, why });
    if (OTHER_MEANING.test(before + ' ' + after)) return open('clause-with-another-meaning');
    if (inOrder) return open('list-in-order');
    if (!/\b(?:stock|shares?|units?)\b/i.test(before + ' ' + after)) return open('no-word-for-shares');
    // "N shares of Class A common stock", "there were N Class A shares". Otherwise a class behind the count opens the next row of a table.
    const gap = after.slice(0, Math.max(0, after.search(/\b(?:class|series)\s?[A-Z]/i))).replace(/, (?=(?:Inc|Corp|Co|Ltd|LLC|L\.?P|N\.V|plc)\b)/gi, ' '), verb = /\b(?:was|were|is|are|had|has):?\s*$/i.test(before);
    if (right.size && (TIED.test(gap) || (!gap.trim() && (verb || !before.trim() || (previous && /\band\s*$/i.test(before)))))) return right.size > 1 ? open('several-classes') : { named: [...right][0], why: 'behind-the-count' };
    if (left.size > 1) return open('several-classes');
    if (left.size) return previous && !verb ? open('class-of-another-count') : { named: [...left][0], why: 'before-the-count' };
    // "Common stock, $.01 par value 34,430,882 Class B Common Stock 11,717,718": the label of the count stands before it.
    return right.size && !/\b(?:stock|shares?)\b/i.test(before) ? open('class-of-another-count') : { named: '', why: 'no-class-named' };
  };
  const reads = findCount(text, value).map(read), told = reads.filter((r) => r.why !== 'no-word-for-shares');
  if (!told.length) return reads[0] || { named: null, why: 'count-not-printed' };
  return new Set(told.map((r) => r.named)).size === 1 ? told[0] : { named: null, why: 'read-in-two-ways' };
}

const letterOf = (name) => name.replace(/^Series /, '');
/** A class tagged as the common stock itself beside lettered classes with a count and a tag of their own (Expedia). A number that is the sum of the others is their total (Kiniksa). */
const ownNeutralTag = (row, all) => {
  const rest = all.filter((c) => c !== row), sum = rest.reduce((n, c) => n + c.value, 0);
  return /^[^;]+;$/.test(row.class) && !classLetter(row.class) && rest.length > 0 && rest.every((c) => /^[^;]+;$/.test(c.class) && classLetter(c.class)) && Math.abs(sum - row.value) > 0.001 * row.value;
};
/** How the filing proves that a count belongs to the class of its listing, or null. The size of the number, the other source and the name of the title alone prove nothing. */
function classProof(row, passage, { hidden = [], classes }) {
  if (!row.symbols?.length || !row.title) return null;
  const title = [...classesNamed(row.title)], tagged = /^[^;]*;$/.test(row.class) ? classLetter(row.class) : null, { named: printed, why } = classBeside(passage, row.value);
  if (title.length > 1) return null;
  const want = title.length ? letterOf(title[0]) : null;
  if (printed && letterOf(printed) !== (want ?? tagged)) return null;
  if (want && tagged === want) return 'class-tagged-with-the-count';
  if (want && printed === title[0]) return 'class-printed-beside-the-count';
  // The count and the title of the listing stand under the same member of the filing.
  if (row.listingProof === 'same-class-member' && (!want || !tagged)) return 'class-tagged-with-the-count';
  // One common title in all, and neither the number nor the balance sheet names a class beside it: a lettered class there makes "common stock" the sum of all (Compass).
  if (!want && row.onlyTitle && printed === '' && !hidden.some((h) => classLetter(h))) return 'one-title-and-no-class-printed';
  if (!want && row.onlyTitle && why === 'list-in-order' && ownNeutralTag(row, classes)) return 'class-tagged-with-the-count';
  return null;
}

/**
 * Writes beside every listed class of a record how the filing proves that the count is that of the listed class; the input is not modified. A class without
 * a proof keeps none, and lib/official-size.js then takes no lower bound from it.
 * @param {object} record officialMarketValue result. @param {{class: string, value: number, passage: ?string}[]} [read] Printed passages of scripts/sec-cover-text-fetch.js.
 * @returns {object} The record with `classProof` at its classes.
 */
function proveClasses(record, read = []) {
  if (!record.classes?.length) return record;
  const passage = (row) => read.find((c) => c.class === row.class && c.value === row.value)?.passage ?? null;
  return { ...record, classes: record.classes.map((row) => { const proof = classProof(row, passage(row), record); return proof ? { ...row, classProof: proof } : row; }) };
}

module.exports = { coverText, findCount, passageOf, ownSharesOf, applyOwnShares, classBeside, proveClasses };
