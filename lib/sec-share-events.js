'use strict';
/**
 * lib/sec-share-events.js: corporate actions after the date of a share count, read from the filings themselves (W17 step 5b, shadow).
 *
 * Three signs, each from SEC: a split ratio in the XBRL of a report, dated after the count; the words of an 8-K or 6-K; and 8-K items
 * that name a completed merger or a change in control. A sign empties the market value; whether the count already includes the
 * action is not guessed. Announced but not yet effective splits are therefore held back too. Only a split whose ratio and effective day are
 * filed is settled (settledSplit).
 */
// A split or a dividend in shares told without the words "stock split": "two-for-one split", "dividend of one additional share", "100% common stock dividend". A sign only.
const COUNT = '(?:\\d[\\d,.]*|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred)(?:-(?:one|two|three|four|five|six|seven|eight|nine))?)(?: ?\\(\\d[\\d,.]*\\))?';
const PLAIN = new RegExp('\\b' + COUNT + '[- ]for[- ]' + COUNT + '[ -](?:[\\w-]+ )?splits?\\b|\\bdividend of (?:an?|' + COUNT + ') (?:(?:additional|new|further|common|ordinary) )*shares?\\b|\\b' + COUNT + ' additional (?:common |ordinary )?shares?\\b[^.;]{0,60}\\bfor (?:each|every)\\b|\\b\\d+(?:\\.\\d+)?(?:%| percent) (?:common |share )*stock dividend\\b', 'i');
const WORDS = /\b(?:stock|share|forward|reverse)[ -]+splits?\b|\bshare consolidation|consolidation of (?:its|the|our|all) (?:[\w-]+ ){0,4}shares|\bshare subdivision|(?:subdivision|sub-division) of (?:its|the|our|all|each) (?:[\w-]+ ){0,4}shares?|(?<!\b(?:common|preferred|preference|class [a-z]) )\bstock dividend|\bbonus issue|\bads ratio|ratio of (?:its|the|our) (?:american depositary|ads)/i;
/** A stock dividend that the text says was decided or paid, also without a ratio or a day; not the terms of a plan, a warrant or a note, nor cash on the common stock. */
const DECLARED = /\b(?:declared|approved|announced|authorized|paid|issued|distributed|completed) (?:an? |the |its )?(?:(?!(?:common|preferred|quarterly|pursuant|to|in|of|as|by|or|and)\b)[\w%.-]+ ){0,3}stock dividend\b/i;
const SPLIT = new RegExp(WORDS.source + '|' + PLAIN.source, 'i');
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
  const own = sentences.filter((s) => SPLIT.test(s) && !CONTRACT.test(s) && (RATIO.test(s) || CHANGE.test(s) || DECLARED.test(s)));
  const dated = own.find((s) => datesIn(s).some((d) => d > countDay));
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
    const force = d.inForce?.find((day) => day > countDay);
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

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const WORD = '(?:' + [...UNITS, ...TENS.slice(2)].sort((a, b) => b.length - a.length).join('|') + '|hundred|thousand)';
// The whole number, never its tail: "thirty-five", "1,500", "one hundred fifty".
const AMOUNT = '(?<![\\w,.$-])(?<!\\b' + WORD + ' )((?:\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?|' + WORD + '(?:[- ](?:and )?' + WORD + ')*))(?:\\s*\\((\\d[\\d,]*)\\))?';
const SECOND = AMOUNT.replace('(?<![\\w,.$-])(?<!\\b' + WORD + ' )', '') + '(?![\\w]|[,.]\\d)';
// "from 450,000,000 to 3,600,000,000" is no ratio, "12:01 a.m." neither.
const NEW_FOR_OLD = new RegExp(AMOUNT + '(?:[- ]for[- ]|-to-| to (?=(?:1|one)\\b)|:(?!\\d\\d\\s*[ap]\\.?m))' + SECOND, 'gi');
/** The same split told by what is added: "seven additional shares for each share held" is eight for one. */
const ADDED = new RegExp(AMOUNT + ' additional shares?\\b[^.;]{0,40}\\bfor (?:each|every) share', 'gi');

/** The number behind words or digits; null when the words do not form one number or contradict the digits behind them. */
function amountOf(words, digits) {
  const read = () => {
    if (/^\d/.test(words)) return Number(words.replace(/,/g, ''));
    let total = 0, part = 0, room = 1000; // room: the next word must be smaller than what the last one left open
    for (const w of words.toLowerCase().split(/[- ]/).filter((x) => x !== 'and')) {
      const n = UNITS.indexOf(w) >= 0 ? UNITS.indexOf(w) : TENS.indexOf(w) * 10;
      if (w === 'thousand') { if (total) return null; total = (part || 1) * 1000; part = 0; room = 1000; } else if (w === 'hundred') { if (part > 9) return null; part = (part || 1) * 100; room = 100; } else if (n < room) { part += n; room = n >= 20 ? 10 : 0; } else return null;
    }
    return total + part;
  };
  const n = read();
  return n > 0 && (digits === undefined || Number(digits.replace(/,/g, '')) === n) ? n : null;
}

const DAY = '((?:[A-Z][a-z]+day, )?[A-Z][a-z]+ \\d{1,2}, 20\\d\\d)';
/** Fewer shares, in whatever words: "reverse", "combined into one", a consolidation. */
const REVERSE = /\breverse\b|\bconsolidation of\b[^.;]{0,60}\bshares|\bshare consolidation|\bcombin\w*\b[^.;]{0,80}\bshares?\b|\bshares?\b[^.;]{0,80}\bcombin\w*\b|\bshares?\b[^.;]{0,80}\binto (?:one|1)\b|\bfewer shares\b/i;
const OF_OTHERS = /\bsubsidiar|\bpreferred\b|\bpreference\b|\baffiliate|\bjoint venture|\bportfolio compan/i;
/** A second action beside the split, or a dividend in shares. */
const FURTHER = /\b(?:second|another|further|additional|subsequent) (?!shares?\b)(?:[\w-]+ ){0,4}splits?\b|\bstock dividend\b|\bdividend of (?:[\w.,-]+ ){1,4}shares?\b|\bdividends? (?:[\w-]+ ){0,4}in (?:shares|stock)\b/i;
const FIRM = /\b([A-Z][\w&'.-]*(?: [A-Z][\w&'.-]*)*),? (?:Corp(?:oration)?|Inc(?:orporated)?|Ltd|Limited|PLC|plc|LLC|N\.V|S\.A|AG|SE|Company|Co)\b(?! (?:Law|Act)\b)/g;
/** The filer as subject at the head of the sentence, after nothing but a date. */
const FILER = '(?:^|\\bOn [A-Z][a-z]+ \\d{1,2}, 20\\d\\d ?, )(?:[Tt]he (?:Company|Corporation|Registrant)|[Ww]e|([A-Z][^,;()]{1,80}(?:, [A-Z][\\w.]+)?) \\((?:the )?"(?:Company|Corporation|Registrant)"\\))';
const SUBJECT = new RegExp(FILER + ' ');
const FILED = new RegExp(FILER + ' filed\\b[^.;]*?\\b[Aa]mendment\\b[^.;]*?\\bto effect (?:the|a|an) [^.;]{0,60}\\b[Ss]plit\\b');
const STOCK_OF = /\bsplit(?: \([^)]{0,40}\))? of ([^;]{1,120})/gi;
const OWN_STOCK = "(?:(?:issued|outstanding|authorized|and),? )*(?:common stock|common shares|ordinary shares)";
const PLANNED = /\b(?:will|would|may|intends?|plans?|expects?|propos\w*|proxy|seek\w*|if)\b/i;
/** The amendment or the split itself, in the past tense; "will become effective" is a plan. The hour stands between the words and the day. */
const IN_FORCE = /\b(?:amendment|split)\b[^.;]{0,30}\bbecame effective\b[^.;]{0,60}?\bon ([A-Z][a-z]+ \d{1,2}, 20\d\d)/gi;
const ADJUSTED = /\btrad(?:e|ing)\b[^.;]*\b(?:split[- ]adjusted|post[- ]split|ex-split|ex-distribution)|\b(?:split[- ]adjusted|post[- ]split|ex-split|ex-distribution)\b[^.;]*\btrad(?:e|ing)\b/i;
/** Only words of time may stand between the split-adjusted trading and its day. */
const TRADES = new RegExp('\\b[Tt]rad(?:e|ing)\\b[^.;,]{0,40}\\b(?:split[- ]adjusted|post[- ]split(?:[- ]adjusted)?) basis,? (?:(?:at|as|of|from|effective|beginning|starting|when|upon|the|market|markets|open|opening|trading|regular|Nasdaq|NYSE) )*on ' + DAY + '|\\b[Aa]t the (?:open|opening|start|commencement) of (?:regular |market )?trading on ' + DAY, 'g');
const UNSURE = /\bor about\b|\bafter\b[^.;]{0,20}\bclose|\bnot\b|\bno longer\b|\binstead\b|\bpostpon|\bdelay/i;
/** The further shares themselves are handed out, not a press release or cash. */
const HANDED_OUT = new RegExp('\\b(?:additional|new) shares\\b[^.;]{0,120}?\\b(?:issued|distributed|delivered)\\b(?: (?:at|after|as|of|the|market|close|open|opening|closing|trading|business))* on (?:or about )?' + DAY + '|\\breceive the (?:additional|new) shares on (?:or about )?' + DAY, 'g');
const firmKey = (name) => String(name || '').replace(/[.,]/g, '').replace(/\/.*$/, '').replace(/^the /i, '').replace(/(?: (?:corp|corporation|inc|incorporated|ltd|limited|plc|llc|nv|sa|ag|se|company|co|holdings?|group))+$/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * What one document says of a split of the firm's own shares.
 * @param {string} text From plainText. @param {string|null} [name] Name of the filer in SEC's filing list; without it a named company counts as another one.
 * @returns {{ratios: Array<number|null>, added: Array<number|null>, reverse: boolean, others: boolean, second: boolean, named: boolean, inForce: string[], effective: (string|null), trading: Array<string|null>, distributed: Array<string|null>}}
 *   ratios are new shares per old one in every sentence on a split, added the further shares per old one, null for a number that cannot be read; reverse, others,
 *   second: it speaks of fewer shares, of preferred stock or another firm, of a second split or a dividend in shares; named: it names a split at all; inForce: every
 *   day on which it says an amendment or split became effective, a sign only. effective is a proof: the filer, as subject of the sentence, filed the amendment to
 *   effect the split of its own common stock and, there or in the next sentence, this became effective on one day. trading: the days from which the shares trade
 *   adjusted for the split, null where that trading is named without one plain day; distributed: the days on which the further shares are handed out, null for "on or about".
 */
function splitFacts(text, name = null) {
  const parts = text.replace(/\b([ap])\.m\.?/gi, '$1m').split(/(?<=[.;!?])\s+(?=[A-Z("])|\s[\u2022\u25cf\u25aa]\s/), about = parts.filter((s) => SPLIT.test(s)), once = (list) => [...new Set(list)], own = firmKey(name);
  const isOwn = (firm) => own !== '' && firmKey(firm).startsWith(own), byFiler = (m) => !!m && (m[1] === undefined || isOwn(m[1]));
  const foreign = (s) => [...s.matchAll(FIRM)].some((m) => firmKey(m[1]) !== '' && !/^the$/i.test(m[1]) && !isOwn(m[1]));
  const mine = (s, stock) => { const m = new RegExp("^(?:(the (?:company|corporation|registrant)'s|our)|(its)|([a-z][^,;']{0,80})'s?) " + OWN_STOCK, 'i').exec(stock); return !!m && (m[1] ? true : m[2] ? byFiler(SUBJECT.exec(s)) : isOwn(m[3])); };
  const stocks = about.flatMap((s) => [...s.matchAll(STOCK_OF)].map((m) => ({ s, own: mine(s, m[1]), its: /^its /i.test(m[1]) })));
  const daysOf = (s) => [...s.matchAll(IN_FORCE)].flatMap((m) => datesIn(m[1])), named = /\bto effect (?:the|a|an) [^.;]{0,60}\bsplit\b/i.test(text);
  const proven = once(parts.flatMap((s, i) => { const m = FILED.exec(s); return byFiler(m) && !PLANNED.test(m[0]) ? daysOf(s + ' ' + (parts[i + 1] || '')) : []; })), inForce = named ? once(parts.flatMap(daysOf)) : [];
  const trading = once(parts.filter((s) => ADJUSTED.test(s)).flatMap((s) => { const days = once([...s.matchAll(TRADES)].flatMap((m) => datesIn(m[1] || m[2]))); return days.length && !UNSURE.test(s) ? days : [null]; }));
  return { ratios: once(about.flatMap((s) => [...s.matchAll(NEW_FOR_OLD)].map((m) => { const k = amountOf(m[1], m[2]) / amountOf(m[3], m[4]); return Number.isFinite(k) && k > 0 ? k : null; }))),
    added: once([...text.matchAll(ADDED)].map((m) => amountOf(m[1], m[2]))), reverse: REVERSE.test(text), others: about.some((s) => OF_OTHERS.test(s) || foreign(s)) || stocks.some((x) => !x.own && !x.its), second: FURTHER.test(text), named: about.length > 0, inForce,
    effective: proven.length === 1 && inForce.length === 1 && stocks.length > 0 && stocks.every((x) => x.own) ? proven[0] : null, trading, distributed: once(parts.flatMap((s) => [...s.matchAll(HANDED_OUT)].flatMap((m) => (/ or about /.test(m[0]) ? [null] : datesIn(m[1] || m[2]))))) };
}

/**
 * The one split after a share count that the filings settle, so that count times ratio is the count of today. Only the plain case counts: an 8-K proves
 * from which day the split is in force; the count was filed before that day; every ratio named after the count, in the text and in the XBRL of a report, is
 * the same whole number (a tag may give the added shares instead, where a text names them); no document after the count speaks of fewer shares, of the
 * shares of another firm, of a second split or a dividend in shares; none filed after the proof names a split again; the filings say from which day a
 * price is one after the split; and nothing but this split is open.
 * @param {{cover: object, asOf: string, covers: object[], documents: object[], events: object[]}} input cover: the filing with the count; covers and
 *   documents as for actionsAfter, a document with the result of splitFacts; events: result of actionsAfter.
 * @returns {{factor: number, effective: string, priceFrom: string, accn: string, filed: string}|null} null leaves the events open. priceFrom is the first day whose
 *   price fits: the day split-adjusted trading begins, or, where no filing speaks of that, the day after the new shares were handed out.
 */
function settledSplit({ cover, asOf, covers, documents, events }) {
  if (!events.length || events.some((e) => !/^split-/.test(e.kind))) return null;
  const after = documents.filter((d) => d.filed >= cover.asOf && d.filed <= asOf), proofs = after.filter((d) => /^8-K/.test(d.form) && d.effective && d.effective > cover.asOf && d.effective <= d.filed);
  if (new Set(proofs.map((d) => d.effective)).size !== 1 || cover.filed >= proofs[0].effective || after.some((d) => d.reverse || d.others || d.second)) return null;
  const { effective, accn, filed } = proofs[0], all = (name) => new Set(after.flatMap((d) => d[name] || []));
  if (after.some((d) => d.named !== false && d.filed > filed) || [...all('inForce')].some((day) => day !== effective)) return null;
  const tagged = covers.filter((c) => c.filed <= asOf).flatMap((c) => c.splits).filter((s) => s.day > cover.asOf && s.value > 0 && s.value !== 1).map((s) => s.value);
  const added = all('added'), named = all('ratios'), [factor] = named;
  if (named.size !== 1 || !Number.isInteger(factor) || factor < 2 || !proofs.some((d) => d.ratios?.length)) return null;
  if (![...added].every((n) => n !== null && n + 1 === factor) || !tagged.every((v) => v === factor || (added.has(v) && v + 1 === factor))) return null;
  const trading = [...all('trading')], last = [...all('distributed')].sort().pop();
  const priceFrom = trading.length ? (trading.length === 1 ? trading[0] : null) : last ? new Date(Date.parse(last) + 86400000).toISOString().slice(0, 10) : null;
  return priceFrom && priceFrom >= effective && !(last > priceFrom) ? { factor, effective, priceFrom, accn, filed } : null;
}

module.exports = { splitFacts, settledSplit, plainText, splitSentences, datesIn, splitAfter, actionsAfter };
