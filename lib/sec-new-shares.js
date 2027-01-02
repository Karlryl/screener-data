'use strict';
/**
 * lib/sec-new-shares.js: whether shares were issued after the date of a share count, read from prospectuses, 8-K and 6-K (W17 b5, shadow).
 *
 * Only a completed issue (closed, or a priced and underwritten offering whose delivery date has passed) makes the count old. An offer,
 * an agreement or a registration changes nothing. No new shares are ever added to a count here; the value stays empty.
 * Pure functions; the filing text is data.
 */
const { datesIn } = require('./sec-share-events.js');
const { boundPossible } = require('./official-size.js');

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH = '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
const DATE = '(?:' + MONTH + '\\s+\\d{1,2},?\\s+20\\d\\d|\\d{1,2}\\s+' + MONTH + ',?\\s+20\\d\\d)';
const QUANTITY = /(?<![\d.,$\u20ac\u00a3])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?\s*million)\s+(?:of\s+)?(?:(?:our|its|the|[A-Z][\w&.-]*(?:\s[A-Z][\w&.-]*){0,3}'s)\s+)?(?:(?:newly[- ]issued|new|additional|registered|unregistered|restricted|firm|underwritten|fully[- ]paid)\s+){0,3}(?:(?:Class|Series)\s+[A-Z](?:-\d)?\s+)?(?:(?:common|ordinary|subordinate voting)\s+)?(?:shares|American\s+Depositary\s+Shares|ADSs|common\s+units)\b/gi;
// What stands right beside a number and shows that it is no newly issued common share.
const NOT_THESE_BEFORE = /(?:upon (?:the )?(?:exercise|conversion|vesting|redemption|exchange)[^.]{0,40}|(?:pursuant to|under) the (?:exercise|conversion)[^.]{0,30}|warrants?(?: \("Warrants"\))? to (?:purchase|subscribe for|acquire)[^.]{0,80}|warrant transactions[^.]{0,120}|(?:acquisition of|acquired|tender offer[^.]{0,80})\s|share capital\b[^.]{0,90}|\bup to (?:an aggregate (?:of )?)?|(?:convertible|exercisable|exchangeable) [^.]{0,30}(?:for|into) (?:up to )?|repurchas\w*[^.]{0,40}|reserved[^.]{0,40}|held [^.]{0,30}treasury[^.]{0,20}|forward (?:sale agreements?|sellers?|purchasers?)[^.]{0,60})$/i;
const NOT_THESE_AFTER = /^[^.;(]{0,60}?(?:\bpreferred\b|issuable|upon (?:the )?(?:exercise|conversion|vesting)|(?:\bheld\b)[^.]{0,30}treasury|\boutstanding\b|\bauthori[sz]ed\b|\brepurchas)/i;
const PLAN = /\b(?:RSUs?|PSUs?|restricted (?:stock|share) units?|incentive (?:plan|scheme)|(?:stock|share) (?:option|incentive) (?:plan|scheme)|(?:stock|share) options|(?:upon|following) (?:the )?exercise of [^.]{0,40}?warrants|warrant (?:transactions|exercise)|employee|ESPP|share scheme|sharesave|scrip|dividend reinvestment|vesting|(?:exercise|exercising) of (?:stock |share )?(?:options|warrants))\b/i;
// Shares given for shares or units of the same group: no issue of new capital.
const SWAP = /in exchange (?:therefor|for (?:an equal number|[^.]{0,60}(?:class [a-z]\b|units\b|shares of [^.]{0,30}(?:class|series))))|scheme of arrangement|redomicil|\bconversion of\b/i;
const DONE = /\b(?:completed|closed|consummated|settled)\b|delivered (?:in connection with|at) the closing|\bat the closing date, (?:we|the company) paid\b|\bclosing occurred\b|announc\w+[^.]{0,60}\b(?:closing|completion)\b|\bfollowing the closing\b|\bthe completion of (?:an|a|its|our|the previously)\b/i;
const DEAL = /consideration|offering|placement|issuance|subscription|rights|financing|acquisition|transaction|merger|sale of/i;
const ISSUER = '(?:we|the company|company|the corporation|the registrant|the partnership)';
// Wording that puts an event into the future or makes it a condition.
const NOT_YET = /\b(?:will|would|shall|may|might|expects? to|expected to|intends? to|proposes? to|agreed to|agree to|to be (?:issued|sold)|subject to|upon (?:the )?(?:closing|completion)|after giving effect|assum\w+|if\b)/i;
const SECONDARY = /secondary (?:public )?offering|selling (?:stock|share|security)holders?|shareholders? selling/i;
const FORWARD = /forward (?:sale|sellers?|purchasers?)/i;
const NOT_AN_EVENT = /classified as treasury shares|issued share capital|total voting rights|shares? in issue\b|convertible note hedge|base amounts?\b|tender offer/i;
const DEBT = /\bnotes\b|debentures|principal amount|\bbonds\b|debt securities/i;
// A completed offering without a number counts only when the sentence says it was one of shares.
const SHARE_DEAL = /rights offering|(?:offering|placement) of (?:[\w$\u20ac.,()" -]{0,60}?)(?:shares|common stock|ordinary shares|ADSs|American Depositary|common units)/i;
const RUNNING = /sales agreements?|equity distribution|at[- ]the[- ]market|\bATM\b|distribution agreements?/i;
const EQUITY_OFFER = /(?:offering|offer and sale|sale|issuance|resale)[^.]{0,120}?(?:shares of (?:our |its |the company's )?(?:class [a-z](?:-\d)? )?common stock|ordinary shares|common shares|american depositary shares|common units)|(?:sales agreement|equity distribution|at[- ]the[- ]market)[^.]{0,200}?(?:common stock|ordinary shares|common shares|american depositary|common units)|shares of (?:our )?(?:class [a-z] )?common stock[^.]{0,80}offered/i;

const day = (s) => Date.parse(s);
const between = (from, to) => Math.round((day(to) - day(from)) / 86400000);
const number = (s) => Math.round(/million/i.test(s) ? parseFloat(s) * 1e6 : Number(s.replace(/,/g, '')));
const clip = (s) => s.replace(/\s+/g, ' ').trim();

/** Sentences with their position; common abbreviations end none. */
function sentences(text) {
  const cuts = [0];
  for (const m of text.matchAll(/(?<!\b(?:No|Inc|Co|Corp|Ltd|U\.S|L\.P|N\.V|S\.A|Mr|Ms|St|Jan|Feb|Mar|Apr|Aug|Sept|Sep|Oct|Nov|Dec)\.)(?<=[.!?])\s+(?=[A-Z(*"'\u2022])|\s[\u2022\u25cf\u25aa]\s/g)) cuts.push(m.index + m[0].length);
  return cuts.map((from, i) => ({ from, text: text.slice(from, cuts[i + 1] ?? text.length) }));
}

/** The quantities of common shares in a sentence that the words beside them do not rule out. */
function quantities(sentence) {
  const out = [];
  for (const m of sentence.matchAll(QUANTITY)) {
    const value = number(m[1]);
    if (value < 10000) continue;
    const before = sentence.slice(Math.max(0, m.index - 110), m.index), after = sentence.slice(m.index + m[0].length, m.index + m[0].length + 90);
    if (NOT_THESE_BEFORE.test(before) || NOT_THESE_AFTER.test(after) || (/including\s+$/i.test(before) && /option/i.test(after))) continue;
    out.push({ value, at: m.index, end: m.index + m[0].length });
  }
  return out;
}

/**
 * The day a past event of one sentence happened, held against the day of the count.
 * @returns {{when: ('after'|'before'|'open'|'undated'), day: (string|null)}}
 */
function whenOf(sentence, countDay, filed) {
  const monthOnly = new RegExp('\\b(?:in|during)\\s+(' + MONTH + ')\\s+(20\\d\\d)\\b', 'gi');
  sentence = sentence.replace(new RegExp('\\b(?:dated(?: as of)?|filed (?:with [^.]{0,60}?)?(?:on)?|agreement of)\\s+' + DATE, 'gi'), ' ');
  // "as of" names a balance date; "subsequent to" a date on or before the count leaves open on which side of it the event fell.
  const since = new RegExp('\\b(?:subsequent to|since|after)\\s+(' + DATE + ')', 'i').exec(sentence);
  sentence = sentence.replace(new RegExp('\\b(?:as of|as at|subsequent to|since|after)\\s+' + DATE, 'gi'), ' ');
  const full = datesIn(sentence.replace(monthOnly, ' ')).filter((d) => d <= filed).sort();
  const last = full[full.length - 1];
  if (last) return { when: last > countDay ? 'after' : last === countDay ? 'open' : 'before', day: last };
  const month = [...sentence.matchAll(monthOnly)].map((m) => m[2] + '-' + String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, '0')).sort().pop();
  if (month) return { when: month > countDay.slice(0, 7) ? 'after' : month === countDay.slice(0, 7) ? 'open' : 'before', day: month + '-28' > filed ? filed : month + '-28' };
  const quarter = /\b(first|second|third|fourth) quarter(?: of)? (20\d\d)\b/i.exec(sentence);
  if (quarter) {
    const end = quarter[2] + ['-03-31', '-06-30', '-09-30', '-12-31'][['first', 'second', 'third', 'fourth'].indexOf(quarter[1].toLowerCase())];
    return end <= countDay ? { when: 'before', day: end } : { when: 'open', day: null };
  }
  if (since) return { when: 'open', day: null };
  const year = /\b(?:in|during) (20\d\d)\b/i.exec(sentence);
  if (year && year[1] < countDay.slice(0, 4)) return { when: 'before', day: null };
  return { when: 'undated', day: null };
}

/** The last calendar quarter end before a day. */
function quarterEndBefore(filed) {
  const [year, month] = filed.split('-').map(Number), first = Math.floor((month - 1) / 3) * 3;
  return new Date(Date.UTC(year, first, 0)).toISOString().slice(0, 10);
}

/** The "date of earliest event reported" on the cover of an 8-K. */
function reportDay(text) {
  const head = text.slice(0, 4000);
  const m = new RegExp('(' + DATE + ')\\s*(?:\\(\\s*)?Date of (?:Report|earliest)', 'i').exec(head) || new RegExp('Date of (?:Report|earliest)[^0-9]{0,60}?(' + DATE + ')', 'i').exec(head);
  return m ? datesIn(m[1])[0] || null : null;
}

/** Words that let a statement on issued or offered shares mean something else than a higher count: shares given up for them, taken back, or counted anew. */
const NOT_ONLY_MORE = /\bexchang(?:e|es|ed|ing) (?:of|for|into)\b|\bin exchange\b|\bconver(?:t|s)|\breclassif|\bredesignat|\bcancel|\breverse\b|\bconsolidat|\brepurchas|\bredeem|\bredemption|\btender|\bmerge|\bin lieu\b|\bselling (?:stock|share|security)holder/i;

/** Events that the document states as having happened: a closed offering, or shares the firm says it issued or sold. */
function pastEvents(text, row, subject, secondaryOnly, offer) {
  const out = [], issuer = new RegExp('\\b' + subject + '\\s+(?:has |have |had )?(?:also |then )?(?:issued|sold)\\b(?! (?:a |an |the |its )?(?:joint )?(?:press|news|announcement|notice|statement))|\\b(?:shares|ADSs|units)[^.]{0,200}?\\b(?:was|were) (?:issued(?! and outstanding)|sold by ' + subject + ')|\\bissued and sold\\b|\\bwas paid through the issuance\\b', 'i');
  const periodic = !/^8-K/.test(row.form) && (row.chars > 30000 || /^424/.test(row.form));
  for (const part of sentences(text)) {
    const s = part.text.length > 900 ? null : part.text;
    const pieces = s ? [s] : [...part.text.matchAll(QUANTITY)].map((m) => part.text.slice(Math.max(0, m.index - 350), m.index + 350));
    for (const sentence of pieces) {
      const found = quantities(sentence);
      const done = DONE.test(sentence) && DEAL.test(sentence), issued = issuer.test(sentence);
      if (!done && !issued) continue;
      if (PLAN.test(sentence) || SWAP.test(sentence) || NOT_AN_EVENT.test(sentence)) continue;
      // "expected to close" and "will close" are no event; a later clause of a past sentence may still speak of the future.
      const verbAt = sentence.search(issued ? issuer : DONE), lead = sentence.slice(Math.max(0, verbAt - 90), verbAt + 20);
      if (NOT_YET.test(lead)) continue;
      const own = new RegExp('(\\d{1,3}(?:,\\d{3})+)\\s+(?:shares|ADSs)[^.;]{0,80}?\\b(?:issued and )?sold by ' + subject, 'i').exec(sentence)
        || new RegExp('of which (\\d{1,3}(?:,\\d{3})+)\\b[^.;]{0,80}?\\bsold by ' + subject, 'i').exec(sentence);
      let value = own ? number(own[1]) : null;
      if (value === null) {
        if (SECONDARY.test(sentence) || (secondaryOnly && !issued)) continue;
        if (FORWARD.test(sentence) && !/\bsettle/i.test(sentence)) continue;
        value = found.length ? found[0].value : null;
      }
      // "The Company completed the Offering" closes the offering that this document describes.
      if (value === null && done && offer && /\b(?:completed|closed|closing of) the (?:Offering|Private Placement)\b/i.test(sentence)) value = offer.shares;
      // The offering's number is the base where the same document names the option shares as additional ones.
      const extra = /including (\d{1,3}(?:,\d{3})+) shares[^.]{0,200}\boption\b/i.exec(sentence);
      const onTop = !!(offer && value === offer.shares && extra && new RegExp('additional (?:up to )?' + extra[1]).test(text));
      if (onTop) value += number(extra[1]);
      // Without a number only the words "completed its rights offering" or "closed its offering" say anything.
      if (value === null && !(done && SHARE_DEAL.test(sentence) && !DEBT.test(sentence) && !/\bpreferred\b|(?<!American )\bdepositary shares/i.test(sentence))) continue;
      const running = RUNNING.test(sentence) || /aggregate (?:gross|net) proceeds/i.test(sentence) && /\b(?:to date|as of|prior to the date|since|from)\b/i.test(sentence);
      // Of the dates in a sentence on a running programme only those that bound the sales say when they were.
      const dated = running ? (sentence.match(new RegExp('(?:\\bon|\\bthrough|\\bas of|\\bto|\\buntil|\\band|\\bended)\\s+' + DATE, 'gi')) || []).join(' ; ') : sentence;
      let { when, day: on } = whenOf(dated, row.countDay, row.filed);
      // An earnings release that speaks of "the quarter" means the quarter that ended before it was filed.
      if (when === 'undated' && /\b2\.02\b/.test(row.items || '') && /\b(?:during|in) the (?:(?:first|second|third|fourth) )?quarter\b/i.test(sentence) && quarterEndBefore(row.filed) <= row.countDay) continue;
      let basis = 'sentence';
      // A closing named in an 8-K without its own day falls on the day of the event the report is about.
      const eventDay = /^8-K/.test(row.form) && /\bclosing\b/i.test(sentence) ? reportDay(text) : null;
      if (when === 'undated' && eventDay && eventDay > row.countDay && eventDay <= row.filed) { when = 'after'; on = eventDay; basis = 'report-date'; }
      if (when === 'open' && on === null) { on = row.filed; basis = 'filing'; }
      if (when === 'undated') {
        if (periodic) continue;
        on = row.filed; basis = 'filing';
        when = between(row.countDay, row.filed) > 10 && !running ? 'after' : 'open';
      }
      if (when === 'before') continue;
      // Shares sold over a period that reaches past the count: how many came after it is not said.
      const period = running && /\b(?:from|since|between|for the period|through|as of|to date|prior to)\b/i.test(sentence);
      out.push({ state: when === 'open' || period ? 'unclear' : 'completed', shares: value, date: on, dateBasis: basis, includesOption: onTop || (offer && value === offer.shares && extra) ? onTop || null : /includ\w+[^.]{0,160}\b(?:option|over-?allotment|greenshoe)\b|\boption\b[^.]{0,80}\bexercised in full\b/i.test(sentence) || null, adds: !NOT_ONLY_MORE.test(sentence), sentence: clip(sentence).slice(0, 400) });
    }
  }
  return out;
}

/** The number of shares the firm itself puts into an offering, with the sentence; null when it offers none. */
function primaryOffer(text, subject, name) {
  const who = name ? '(?:we|the company|' + name + '[\\w&.\' ]{0,30}?)' : subject;
  const q = '((?:\\(i\\) )?\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)? million)';
  const kind = "\\s+(?:of )?(?:(?:our|its|the Company's) )?(?:(?:newly issued|new) )?(?:(?:Class|Series) [A-Z](?:-\\d)? )?(?:(?:common|ordinary|subordinate voting) )?(?:shares|ADSs|American Depositary Shares|common units)\\b";
  const any = (n) => '(?:[^.]|\\.(?!\\s+[A-Z])){0,' + n + '}?';
  const patterns = [
    '\\b' + who + ' (?:are|is) (?:offering|selling) (?:\\(i\\) |an aggregate of )?' + q + kind,
    '\\b' + who + '\\b' + any(160) + '\\b(?:agreed to (?:issue and )?sell|proposes to issue and sell)\\b(?:(?!selling (?:stock|share)holder)[^.]){0,200}?' + q + kind,
    'underwriting agreement\\b' + any(500) + '\\bto (?:issue and )?sell (?:an aggregate of )?' + q + kind,
    '\\boffering(?: and sale)? by ' + subject + ' of (?:an aggregate of )?' + q + kind,
    '\\b(?:pricing|priced)\\b[^.]{0,200}?\\b(?:offering|placement) (?:of |and sale of )?(?:\\(i\\) |an aggregate of )?' + q + kind,
    q + kind + '[^.]{0,80}?\\bto be (?:issued and )?sold by ' + subject,
  ];
  for (const [i, pattern] of patterns.entries()) {
    const m = new RegExp(pattern, 'i').exec(text);
    if (!m) continue;
    const sentence = text.slice(Math.max(0, m.index - 80), m.index + m[0].length + 200);
    if (i > 0 && SECONDARY.test(sentence) && !/by (?:the company|us)\b/i.test(sentence)) continue;
    const before = text.slice(Math.max(0, m.index - 60), m.index);
    if (/selling (?:stock|share)holders?[^.]{0,20}$/i.test(before)) continue;
    return { shares: number(m[1].replace('(i) ', '')), sentence: clip(sentence).slice(0, 400), at: m.index };
  }
  return null;
}

/** The last day on which the offering is said to be delivered or closed. */
function deliveryDay(text) {
  const out = [];
  const forms = [
    '\\b(?:expects?|expected) to (?:deliver|close|be delivered|occur|settle)\\b[^.]{0,260}?\\b(?:on or about|on|by)\\s+(?:[A-Z][a-z]+day,\\s+)?(' + DATE + ')',
    '\\bexpects? (?:that )?(?:the )?delivery\\b[^.]{0,200}?\\b(?:on or about|on)\\s+(' + DATE + ')',
    '\\b(?:delivery|closing|settlement)\\b[^.]{0,200}?\\b(?:(?:is|are) expected|will (?:be made|occur|take place))\\b[^.]{0,160}?\\b(?:on or about|on)\\s+(' + DATE + ')',
  ];
  forms.push('\\b(?:offering|private placement)(?: \\([^)]{0,40}\\))? (?:closed|was completed|was consummated) on (' + DATE + ')');
  for (const form of forms) for (const m of text.matchAll(new RegExp(form, 'gi'))) out.push(...datesIn(m[1]));
  return out.sort().pop() || null;
}

/**
 * What one filing document says about an issue of shares after the count day.
 * @param {{form: string, filed: string, countDay: string, chars?: number, text: string, accn: string, url?: string, doc?: string}} row
 *   One document; text is its plain text or the beginning of it.
 * @param {{asOf: string, name?: string}} options Data day and the firm's name.
 * @returns {{state: ('none'|'announced'|'completed'|'unclear'), shares: (number|null), includesOption: (boolean|null), date: (string|null),
 *   sentence: (string|null), accn: string, url: (string|null), events: object[], needsFull: boolean}} `events` holds every completed or
 *   unclear statement; `needsFull` asks for the whole document when only its beginning was given and that leaves the state open.
 */
function classifyDocument(row, { asOf, name } = {}) {
  const text = String(row.text || '').replace(/[\s\u00a0\u200b]+/g, ' ');
  const word = String(name || '').replace(/^The /i, '').split(/[\s,.]+/)[0].replace(/[^\w&-]/g, '');
  const firm = word.length >= 3 ? word : '';
  const subject = firm ? '(?:we|the company|company|the corporation|the registrant|the partnership|' + firm + "(?: [A-Z][\\w&.]*){0,3})" : ISSUER;
  const head = text.slice(0, 5000);
  const prospectus = /^424/.test(row.form);
  const preliminary = prospectus && /S ?UBJECT TO C ?OMPLETION|PRELIMINARY PROSPECTUS|preliminary pricing supplement/i.test(head);
  const resale = prospectus && /\bresale\b|selling (?:stock|share|security)holders?/i.test(head);
  const offer = row.filed <= asOf ? primaryOffer(text, subject, firm) : null;
  const secondaryOnly = !offer && /(?:will not (?:receive|be receiving)|did not receive) any (?:of the )?proceeds|selling (?:shareholder|stockholder)s? (?:has |have )?agreed to sell/i.test(text);
  const events = row.filed <= asOf ? pastEvents(text, row, subject, secondaryOnly, offer) : [];
  let announced = preliminary || resale ? EQUITY_OFFER.test(head) : EQUITY_OFFER.test(text);
  if (offer) {
    announced = true;
    // Shares that a forward purchaser borrows and sells are not new; the firm delivers its own only when it settles.
    const borrowed = FORWARD.test(text) && [...text.matchAll(/forward (?:purchasers?|sellers?|counterpart\w+)[^.]{0,260}?\b(?:sell|selling|sold)\b[^.]{0,100}?(\d{1,3}(?:,\d{3})+)/gi), ...text.matchAll(/forward sale agreements?[^.]{0,120}?relating to (?:an aggregate of )?(\d{1,3}(?:,\d{3})+)/gi)].some((m) => number(m[1]) === offer.shares);
    const priced = /public offering price|price to (?:the )?public|offering price of (?:US)?[$\u20ac]|purchase price of (?:US)?\$|(?:price|US) ?\$ ?\d[\d.,]* per/i.test(text);
    if (!preliminary && priced && !borrowed && !RUNNING.test(offer.sentence)) {
      const delivered = deliveryDay(text), firmCommitment = /underwrit/i.test(text) && !/best[- ]efforts/i.test(text);
      const base = { shares: offer.shares, includesOption: false, adds: !NOT_ONLY_MORE.test(offer.sentence), sentence: offer.sentence };
      if (delivered && delivered <= asOf && delivered > row.countDay) events.push({ ...base, state: firmCommitment ? 'completed' : 'unclear', date: delivered, dateBasis: firmCommitment ? 'delivery-passed' : 'expected-close-passed', priced: true });
      else if (!delivered && row.filed > row.countDay) events.push({ ...base, state: 'unclear', date: row.filed, dateBasis: 'no-delivery-date', priced: true, pending: true });
    }
  }
  const state = events.some((e) => e.state === 'completed') ? 'completed' : events.length ? 'unclear' : announced ? 'announced' : 'none';
  const first = events.find((e) => e.state === state);
  const truncated = Number(row.chars) > String(row.text || '').length;
  return { state, shares: first?.shares ?? null, includesOption: first?.includesOption ?? null, date: first?.date ?? null, sentence: first?.sentence ?? null, accn: row.accn, url: row.url ?? null, events, needsFull: truncated && ((prospectus && !preliminary && !!offer && !events.some((e) => e.state === 'completed')) || state === 'unclear') };
}

/** Whether two statements speak of the same issue: the same number, a base number and its total with the option, or no number. */
function sameIssue(a, b) {
  const near = Math.abs(between(a.date, b.date)) <= 10;
  if (a.shares === null || b.shares === null) return near;
  if (a.shares === b.shares) return Math.abs(between(a.date, b.date)) <= 45;
  const [small, big] = a.shares < b.shares ? [a.shares, b.shares] : [b.shares, a.shares];
  return near && big <= small * 1.16;
}

/**
 * The issues of one firm: the statements of all its documents, each issue counted once.
 * @param {ReturnType<typeof classifyDocument>[]} documents Results for the firm's documents.
 * @param {{failed?: string[]}} options Accession numbers of documents that could not be read.
 * @returns {{result: ('no-new-shares'|'new-shares'|'unclear'|'fetch-failed'), onlyMore?: boolean, issues: object[], failed: string[]}}
 *   `new-shares` lists the completed issues, `unclear` the open ones; `onlyMore` stands where every open one names a number of shares
 *   that the firm issued or offered and nothing in it can lower the count.
 */
function combineFirm(documents, { failed = [] } = {}) {
  const events = documents.flatMap((doc) => doc.events.map((e) => ({ ...e, accn: doc.accn, url: doc.url })));
  const issues = [];
  const rank = (e) => (e.state === 'completed' ? 0 : 1);
  for (const e of events.sort((a, b) => rank(a) - rank(b) || (b.shares ?? 0) - (a.shares ?? 0))) {
    const home = issues.find((issue) => sameIssue(issue, e));
    if (!home) { issues.push({ state: e.state, shares: e.shares, includesOption: e.includesOption, date: e.date, dateBasis: e.dateBasis, sentence: e.sentence, adds: !!e.adds, accn: e.accn, url: e.url, documents: [e.accn] }); continue; }
    home.adds = home.adds && !!e.adds;
    if (home.shares === null) home.shares = e.shares;
    if (!home.documents.includes(e.accn)) home.documents.push(e.accn);
    if (home.shares === e.shares && e.includesOption) home.includesOption = true;
  }
  const done = issues.filter((issue) => issue.state === 'completed');
  const result = done.length ? 'new-shares' : issues.length ? 'unclear' : failed.length ? 'fetch-failed' : 'no-new-shares';
  const onlyMore = result === 'unclear' && !failed.length && issues.every((issue) => issue.adds && issue.shares !== null);
  return { result, ...(onlyMore && { onlyMore }), issues: done.length ? done : issues, failed };
}

/**
 * Whether a form 425 says that the firm itself filed it about one other company: it is then the buyer in the merger, and its own shares stay.
 * @param {string} text Plain text of the form. @param {string} name The firm's name.
 * @returns {boolean} False also where the head of the form does not say it.
 */
function isBuyer(text, name) {
  const word = String(name || '').replace(/^The /i, '').split(/[\s,.]+/)[0], head = String(text || '').slice(0, 3000);
  const by = /\bFiled by:?\s+(.{2,120}?)\s*(?:\(Commission File|Pursuant to Rule 425)/i.exec(head), about = /\bSubject Company:?\s+(.{2,120}?)\s*\(?Commission File/i.exec(head);
  const names = (found) => found[1].toLowerCase().split(/[^\w&-]+/).includes(word.toLowerCase());
  return word.length >= 3 && !!by && !!about && names(by) && !names(about);
}

const REASON = { 'new-shares': 'new-shares-after-count', unclear: 'new-shares-unclear', 'fetch-failed': 'new-shares-fetch-failed' };

/**
 * A new official-share record in which a count that an issue may have overtaken gives no full value; the input is not modified.
 * A record that is already empty keeps its reason, unless that reason allows a lower bound and the state does not. Where only more shares are
 * possible the old count of a firm with a full value stays a lower bound (`new-shares-not-settled`).
 * @param {object} record officialMarketValue result. @param {{result: string, onlyMore?: boolean, issues?: object[]}} firm Result of combineFirm.
 * @returns {object} Record for sizeEvidence.
 */
function applyNewShares(record, firm) {
  if (firm?.result === 'no-new-shares') return record;
  const full = Number.isFinite(record.value), reason = full && firm?.result === 'unclear' && firm.onlyMore ? 'new-shares-not-settled' : REASON[firm?.result] || REASON['fetch-failed'];
  const replace = full || (boundPossible(record) && firm?.result !== 'new-shares');
  return { ...record, ...(replace && { value: null, reason }), estimate: undefined, newShares: { result: firm?.result || 'fetch-failed', issues: firm?.issues || [] } };
}

module.exports = { classifyDocument, combineFirm, applyNewShares, isBuyer };
