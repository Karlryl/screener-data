'use strict';
/**
 * lib/sec-deal-direction.js: what an 8-K listed with item 2.01 reports: a purchase by the filer, no deal at all, or something else (W17).
 *
 * SEC gives a completed purchase and a completed sale the same item. A purchase leaves the filed figures true for the period they name; a sale
 * or spin-off does not describe the firm of today any more (lib/sec-business-exits.js). Two things must hold for a purchase: a sentence whose
 * subject is the filer says that it completed one, and no wording of a sale, a spin-off or a takeover of the filer stands anywhere in the
 * filing. Everything else is `unclear`, and the firm stays empty until somebody has read the text. Some filers list their quarterly results
 * (item 2.02) as 2.01 by mistake (ONEOK, Plains, NCR Voyix): such a text is `no-deal`.
 * How well it reads: docs/w17/letzte-meldung.md.
 */
const END = '(?:complet(?:ed|ion of|ing)|consummat(?:ed|ion of|ing)|clos(?:ed|ing of)|effected|finali[sz]ed)';
const LEAVES = '(?:sale|sold|divestitures?|divested|dispositions?|disposals?|disposed|separation|spin-?off|spun off|split-?off|distribution|distributed|carve-?out|contribut(?:ed|ion)|exchange)';
const char = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ');
/** The text of a filing without markup. */
function plain(html) {
  return String(html).replace(/<ix:header[\s\S]*?<\/ix:header>|<(script|style|head)[\s>][\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x([0-9a-f]+);/gi, (_, n) => char(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => char(Number(n)))
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&rsquo;/gi, '’').replace(/&[lr]dquo;/gi, '"').replace(/[“”]/g, '"').replace(/[\s\u200b]+/g, ' ').trim();
}
// The headings of an 8-K as SEC words them. "As defined in Item 2.01 below" is no heading (Azenta sold a business behind such a sentence).
const GAP = '\\s*[.:\\u2013\\u2014-]?\\s*', DEAL = new RegExp('\\bItem\\s*2\\.01' + GAP + '(?=Completion\\b)', 'i');
const NEXT = new RegExp('\\bItem\\s*[1-9]\\.\\d\\d' + GAP + '(?=(?:Entry into|Termination of|Bankruptcy|Mine Safety|Results of Op|Creation of|Triggering|Costs Assoc|Material (?:Impair|Modif|Cyber)|Notice of|Unregistered|Changes? in|Non-?Reliance|Departure|Election of|Amendments? to|Temporary|Submission|Shareholder|Regulation FD|Other Events|Financial Statements)\\b)', 'i');
const ANY = new RegExp('\\b(?:Introductory|Explanatory) Note\\b|' + DEAL.source + '|' + NEXT.source, 'i'), LAST = new RegExp('\\bItem\\s*9\\.01' + GAP + '(?=Financial)', 'i');
/** From the plain text: item 2.01, the note before it or item 1.01 when item 2.01 only refers to them, and everything from the first heading to the exhibits. */
function dealText(s) {
  const from = s.search(DEAL);
  if (from < 0) return null;
  const rest = s.slice(from).replace(DEAL, ''), to = rest.search(NEXT), own = to < 0 ? rest : rest.slice(0, to), start = Math.min(from, s.search(ANY));
  const refers = /(?:Introductory Note|Explanatory Note|Item\s*[1-9]\.\d\d)[^.]{0,200}(?:incorporated|set forth)|(?:incorporated|set forth)[^.]{0,200}(?:Introductory Note|Explanatory Note|Item\s*[1-9]\.\d\d)/i.test(own);
  const end = s.slice(from).search(LAST), whole = s.slice(start, end < 0 ? undefined : from + end);
  return { whole, text: refers || own.length < 300 ? whole : own };
}
/** The short names a filing gives the registrant behind its full name: Kimberly-Clark Corporation ... ("K-C" or the "Company"). */
function aliases(text, first) {
  if (first.length < 3) return [];
  const m = new RegExp('\\b' + first.replace(/[^\w]/g, '\\$&') + '\\b[^()]{0,120}\\(([^()]{3,80})\\)', 'i').exec(text);
  return m ? [...m[1].matchAll(/"\s?([^"]{3,30}?)\s?"/g)].map((x) => x[1]).filter((x) => !/^(?:the )?(?:Company|Seller|Purchaser|Buyer|Parent|Registrant|Merger Sub)/i.test(x)) : [];
}

// Words of the short notice that comes with quarterly results.
const NOTICE = /\b(?:announc\w*|press release|news release|furnish\w*|exhibits?|incorporated|deemed|filed|filing|posted|website|webcast|conference call|Regulation FD|presents|presentation|Cover Page|dividends?|results|guidance|GAAP)\b/i;

/**
 * What the 8-K reports.
 * @param {string} html Main document of the 8-K. @param {string} [name] Name of the filer at SEC.
 * @returns {'purchase'|'no-deal'|'unclear'} purchase: the filer bought something and nothing in the text could be a sale; unclear: anything the text does not settle.
 */
function dealKind(html, name = '') {
  const all = plain(html), mistaken = !/\b2\.01\b/.test(all) && /\bResults of Operations and Financial Condition\b/i.test(all), d = mistaken ? { whole: all, text: all } : dealText(all);
  if (!d) return 'unclear';
  const first = name.split(/[\s,]+/)[0].replace(/[^\w&.-]/g, ''), us = '(?:the Company|the Registrant|the Corporation|the Partnership|the Trust|the Operating Partnership|\\b[Ww]e\\b' + [first, ...aliases(d.whole, first)].filter((x) => x.length > 2).map((x) => '|\\b' + x.replace(/[^\w ]/g, '\\$&') + '\\b').join('') + ')';
  const clean = (x) => x.replace(/Completion of (?:an? )?Acquisition or Disposition of Assets/gi, ' ').replace(/(?:purchase and sale|sale and purchase|purchase, sale|contribution and exchange)(?: and \w+)? agreements?/gi, 'agreement').replace(/\bNo\. ?\d/g, 'No').replace(/\b(Inc|Corp|Ltd|Co|L\.P|N\.V|S\.A|plc|LLC|U\.S)\./g, '$1'), t = clean(d.text), whole = clean(d.whole);
  const disposal = [END + '[^.]{0,140}\\b' + LEAVES + '\\b', us + '[^.]{0,120}\\b(?:sold|divested|disposed of|distributed|spun off|transferred|agreed to sell)\\b', '(?:acquired?|purchased?)[^.]{0,200}\\bfrom (?:us\\b|our\\b|' + us + ')', '\\b(?:was|were|been|previously|formerly|until)\\b[^.]{0,60}\\b(?:owned|held) by (?:us\\b|' + us + ')', us + '[^.]{0,60}\\b(?:no longer|ceased to) (?:owns?|holds?|controls?)\\b', '\\b(?:no longer|ceased to be) [^.]{0,60}\\b(?:subsidiar(?:y|ies)|part|business|unit|division) of ' + us, '\\bformer\\b[^.,;]{0,60}\\bsubsidiar(?:y|ies) of ' + us, '\\b(?:is|are) now (?:\\w+ ){0,2}owned by (?!' + us + ')', us + '[^.]{0,60}\\b(?:as (?:the )?)?"?Sellers?"?\\b[^.]{0,20}\\)', '\\bsale of\\b[^.]{0,120}\\b(?:business|segment|division|facilities|properties|subsidiary|interests)\\b',
    '(?:acquisition of|merged? with and into|merger with) (?:the Company|the Registrant)', '(?:the Company|the Registrant)(?: is| was)? (?:surviv|continu|became an? (?:direct |indirect |and |, )*wholly[- ]owned)', 'change (?:in|of) control of (?:the Company|the Registrant)',
    // Somebody else is the buyer: what was bought belonged to the filer, or a named buyer who is not the filer did it.
    '\\b(?:acquired?|acquisition of|purchased?|purchase of)\\b(?:(?!\\b(?:through|by|as an?|becom\\w+|surviv\\w+|merged)\\b|\\bMerger Sub)[^.]){0,200}?\\b(?:subsidiar(?:y|ies)|businesse?s?|segments?|divisions?|units?|operations) of ' + us, '\\b(?:acquired?|acquisition of|purchased?|purchase of) (?:[^.,;]{0,60} )?(?:our|' + us + "['’]s?) [^.,;]{0,60}\\b(?:business|segment|division|subsidiar|unit|operations|facilit|properties|interests?)\\b", '\\b(?:disposed of|divest\\w*|spun off)\\b', '\\b(?:acquisition|purchase) of [^.;()]{0,100}(?<!\\blimited) by (?!reference|means|virtue|way|reason|and |or |its\\b|our\\b|an? |one of|operation|' + us + ')', '\\bin exchange for (?:its|our|' + us + "['’]s?) [^.;]{0,60}\\b(?:business|segment|division|subsidiar|unit|operations|facilit|properties|interests?)", '\\bsubsidiar(?:y|ies)\\b[^.]{0,60}\\bsold\\b',
    ...['Buyer', 'Purchaser', 'Acquirer', 'Acquiror'].filter((w) => !new RegExp(us + '[^.]{0,120}"\\s?(?:the )?' + w + '\\s?"', 'i').test(whole)).map((w) => '\\b' + w + '\\b[^.]{0,80}\\b(?:acquired|purchased|' + END + '[^.]{0,40}\\b(?:acquisition|purchase))\\b')];
  // Only a sentence whose subject is the filer counts, with nothing between its name and the verb but a description of it or of its own subsidiary:
  // "the Company announced the completion of Northstar's acquisition" and "the agreement with the Company, Northstar acquired" name another buyer.
  const rest = '(?:,? (?:' + [...name.split(/[\s,]+/).slice(1).map((w) => w.replace(/[^\w&-]/g, '')).filter(Boolean), 'Inc', 'Incorporated', 'Corp', 'Corporation', 'Company', 'Co', 'Ltd', 'Limited', 'LLC', 'plc', 'Holdings', 'Group'].join('|') + ')\\b){0,6}';
  const subject = '(?<!\\b(?:with|from|to|by|between|among|than|and|for) )(?<!(?<!(?<!\\bformer (?:[\\w-]+ ){0,3})\\bsubsidiary) of )' + us + rest + '(?: ?\\([^()]{0,160}\\))?(?:,? an? [^.,;()]{0,80}(?:corporation|company|partnership|trust|entity)(?: ?\\([^()]{0,160}\\))?,?)?(?:,? (?:acting )?(?:through|via|by and through) (?:its|our|an?|one of (?:its|our)) [^.;]{0,160}?\\b(?:subsidiar(?:y|ies)|affiliates?|partnership)\\b[^.;]{0,120}?,)?';
  const named = '(?: ?\\([^()]{0,80}\\))?', own = '(?:the|its|our|their|this|such)? ?(?:[\\w-]+ ){0,4}?', did = ' (?:(?:has|have|had|also|successfully|then|thereby|indirectly|directly|today) ){0,3}';
  const purchase = [subject + did + END + ' (?:on )?' + own + '(?:acquisition|purchase)' + named + ' of (?!its\\b|our\\b|' + us + ')', subject + did + '(?:acquired|purchased) (?!by\\b|its\\b|our\\b)', subject + ' announced (?:that (?:it|we)' + did + END + ' ' + own + '|the (?:completion|consummation|closing) of (?:its|our) (?:[\\w-]+ ){0,3}?)(?:acquisition|purchase)' + named + ' of (?!its\\b|our\\b)',
    '(?:surviving|survives?|survived|continuing|continues|becoming)\\b[^.]{0,140}\\ban? (?:new |direct|indirect|and|,| )*wholly[- ]owned subsidiary of ' + us];
  const hit = (list, x) => list.some((p) => new RegExp(p, 'i').test(x));
  // A sale anywhere in the filing leaves it open.
  if (hit(disposal, whole)) return 'unclear';
  // Results filed under the wrong item: any word of a sale leaves it open.
  // Every sentence must be one of a results notice, and none may hold a word of a sale.
  if (mistaken) return !t.split(/Results of Operations and Financial Condition\s*\.?/i).slice(1).join(' ').split(/\bSIGNATURES?\b/)[0].split(/\.\s+/).every((x) => x.trim().length < 25 || NOTICE.test(x)) || /\b(?:sale|sold|sells?|exit(?:s|ed|ing)?|transactions?|now (?:owns?|held)|closed|divest\w*|dispos\w*|separat\w*|spin-?offs?|spun|split-?offs?|carve-?outs?|discontinu\w*|deconsolidat\w*|transferred|former (?:[\w-]+ ){0,3}(?:subsidiar|business|segment|division)\w*|(?:owned|acquired|purchased) by|buyers?|purchasers?)\b/i.test(t) ? 'unclear' : 'no-deal';
  return hit(purchase, t) ? 'purchase' : 'unclear';
}
module.exports = { dealKind };
