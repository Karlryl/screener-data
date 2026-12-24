'use strict';
/**
 * lib/sec-deal-direction.js: what an 8-K listed with item 2.01 reports: a purchase by the filer, no deal at all, or something else (W17).
 *
 * SEC gives a completed purchase and a completed sale the same item. A purchase leaves the filed figures true for the period they name; a sale
 * or spin-off does not describe the firm of today any more (lib/sec-business-exits.js). Only a clear purchase counts as one: any wording of a
 * sale, a spin-off, a distribution or a takeover of the filer itself, or no known wording at all, is `unclear`, and the firm stays empty. Some
 * filers list their quarterly results (item 2.02) as 2.01 by mistake (ONEOK, Plains, NCR Voyix): such a text is `no-deal`.
 * Measured on 2026-12-24: none of 21 read 8-Ks that were no purchase passes as one, and all 23 purchases found among 80 others drawn by chance are right (docs/w17/letzte-meldung.md).
 */
const END = '(?:complet(?:ed|ion of|ing)|consummat(?:ed|ion of|ing)|clos(?:ed|ing of)|effected|finali[sz]ed)';
const LEAVES = '(?:sale|sold|divestitures?|divested|dispositions?|disposals?|disposed|separation|spin-?off|spun off|split-?off|distribution|distributed|carve-?out|contribut(?:ed|ion)|exchange)';
const char = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ');
/** The text of a filing without markup. */
function plain(html) {
  return String(html).replace(/<ix:header[\s\S]*?<\/ix:header>|<(script|style|head)[\s>][\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x([0-9a-f]+);/gi, (_, n) => char(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => char(Number(n)))
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&rsquo;/gi, '’').replace(/&[lr]dquo;/gi, '"').replace(/[“”]/g, '"').replace(/[\s\u200b]+/g, ' ').trim();
}
/** From the plain text: item 2.01, and the note before it or item 1.01 when item 2.01 only refers to them. */
function dealText(s) {
  const from = s.search(/\bItem\s*2\.01\b/i);
  if (from < 0) return null;
  const rest = s.slice(from).replace(/^Item\s*2\.01\.?\s*/i, ''), to = rest.search(/\bItem\s*[1-9]\.\d\d\s*\.?\s*(?=[A-Z])/), own = to < 0 ? rest : rest.slice(0, to);
  const refers = /(?:Introductory Note|Explanatory Note|Item\s*[1-9]\.\d\d)[^.]{0,200}(?:incorporated|set forth)|(?:incorporated|set forth)[^.]{0,200}(?:Introductory Note|Explanatory Note|Item\s*[1-9]\.\d\d)/i.test(own);
  const stop = s.search(/\bItem\s*9\.01\b/i), start = s.search(/\b(?:Introductory|Explanatory) Note\b|\bItem\s*1\.0[12]\b/i);
  return { own, text: refers || own.length < 300 ? s.slice(start >= 0 && start < from ? start : from, stop > from ? stop : undefined) : own };
}
/** The short names a filing gives the registrant behind its full name: Kimberly-Clark Corporation ... ("K-C" or the "Company"). */
function aliases(text, first) {
  if (first.length < 3) return [];
  const m = new RegExp('\\b' + first.replace(/[^\w]/g, '\\$&') + '\\b[^()]{0,120}\\(([^()]{3,80})\\)', 'i').exec(text);
  return m ? [...m[1].matchAll(/"\s?([^"]{3,30}?)\s?"/g)].map((x) => x[1]).filter((x) => !/^(?:the )?(?:Company|Seller|Purchaser|Buyer|Parent|Registrant|Merger Sub)/i.test(x)) : [];
}

/**
 * What the 8-K reports.
 * @param {string} html Main document of the 8-K. @param {string} [name] Name of the filer at SEC.
 * @returns {'purchase'|'no-deal'|'unclear'} purchase: the filer bought something and nothing in the text could be a sale; unclear: anything the text does not settle.
 */
function dealKind(html, name = '') {
  const all = plain(html), mistaken = !/\b2\.01\b/.test(all) && /\bResults of Operations and Financial Condition\b/i.test(all), d = mistaken ? { own: all, text: all } : dealText(all);
  if (!d) return 'unclear';
  const first = name.split(/[\s,]+/)[0].replace(/[^\w&.-]/g, ''), us = '(?:the Company|the Registrant|the Corporation|the Partnership|the Trust|the Operating Partnership|\\b[Ww]e\\b' + [first, ...aliases(d.text, first)].filter((x) => x.length > 2).map((x) => '|\\b' + x.replace(/[^\w ]/g, '\\$&') + '\\b').join('') + ')';
  const t = d.text.replace(/Completion of (?:an? )?Acquisition or Disposition of Assets/gi, ' ').replace(/(?:purchase and sale|sale and purchase|purchase, sale|contribution and exchange)(?: and \w+)? agreements?/gi, 'agreement').replace(/\bNo\. ?\d/g, 'No').replace(/\b(Inc|Corp|Ltd|Co|L\.P|N\.V|S\.A|plc|LLC|U\.S)\./g, '$1');
  const disposal = [END + '[^.]{0,140}\\b' + LEAVES + '\\b', us + '[^.]{0,120}\\b(?:sold|divested|disposed of|distributed|spun off|transferred|agreed to sell)\\b', 'acquired?[^.]{0,200}\\bfrom ' + us, us + '[^.]{0,60}\\b(?:as (?:the )?)?"?Sellers?"?\\b[^.]{0,20}\\)', '\\bsale of\\b[^.]{0,120}\\b(?:business|segment|division|facilities|properties|subsidiary|interests)\\b',
    '(?:acquisition of|merged? with and into|merger with) (?:the Company|the Registrant)', '(?:the Company|the Registrant)(?: is| was)? (?:surviv|continu|became an? (?:direct |indirect |and |, )*wholly[- ]owned)', 'change (?:in|of) control of (?:the Company|the Registrant)',
    // Somebody else is the buyer: what was bought belonged to the filer, or a named buyer who is not the filer did it.
    '\\b(?:acquired?|acquisition of|purchased?|purchase of)\\b(?:(?!\\b(?:through|by|as an?|becom\\w+|surviv\\w+|merged)\\b|\\bMerger Sub)[^.]){0,200}?\\b(?:subsidiar(?:y|ies)|businesse?s?|segments?|divisions?|units?|operations) of ' + us, '\\b(?:acquired?|acquisition of|purchased?|purchase of) (?:[^.,;]{0,60} )?(?:our|' + us + "['’]s?) [^.,;]{0,60}\\b(?:business|segment|division|subsidiar|unit|operations|facilit|properties|interests?)\\b", '\\b(?:disposed of|divested|spun off)\\b', '\\bsubsidiar(?:y|ies)\\b[^.]{0,60}\\bsold\\b',
    ...['Buyer', 'Purchaser', 'Acquirer', 'Acquiror'].filter((w) => !new RegExp(us + '[^.]{0,120}"\\s?(?:the )?' + w + '\\s?"', 'i').test(t)).map((w) => '\\b' + w + '\\b[^.]{0,80}\\b(?:acquired|purchased|' + END + '[^.]{0,40}\\b(?:acquisition|purchase))\\b')];
  // The filer itself must be the one who bought; "announced that somebody bought" names another one.
  const upTo = (n) => '(?:(?!\\bthat (?!it\\b|we\\b|' + us + '))[^.]){0,' + n + '}';
  const purchase = [us + upTo(260) + END + '[^.]{0,160}\\b(?:acquisition|purchase|acquire)\\b', us + upTo(200) + '\\b(?:acquired|purchased)\\b', '(?:surviv|continu|becom|became|is now)[^.]{0,140}\\ban? (?:new |direct|indirect|and|,| )*wholly[- ]owned subsidiary of ' + us];
  const hit = (list) => list.some((p) => new RegExp(p, 'i').test(t));
  if (hit(disposal)) return 'unclear';
  // Results filed under the wrong item: any word of a sale leaves it open.
  if (mistaken) return /\b(?:sale of|sold|divest\w*|dispos(?:al|ed|ition)\w*|separation|spin-?off|spun|split-?off|carve-?out|discontinued)\b/i.test(t) ? 'unclear' : 'no-deal';
  return hit(purchase) ? 'purchase' : 'unclear';
}
module.exports = { dealKind };
