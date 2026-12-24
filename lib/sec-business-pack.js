'use strict';
/**
 * lib/sec-business-pack.js: what a reader needs from one annual report: the opening of the business description, its segment
 * part and revenue by segment and by product (W17 step 5c, shadow). Pure: text in, values out.
 *
 * Every part says whether it is there and, if not, why. Nothing is filled from elsewhere.
 * The context and unit reading of the instance follows lib/sec-xbrl-instance.js of branch amtlich/s4-sec (copied in part).
 */
const ANNUAL = /^(10-K|10-KT|20-F|40-F)(\/A)?$/;

/**
 * Annual reports of one registrant that were filed before a day, newest first; amendments stay in the list.
 * @param {object} subs SEC submissions of the registrant.
 * @param {string} before First day that no longer counts (YYYY-MM-DD).
 * @returns {Array<{form: string, filed: string, period: string, accn: string, doc: string}>}
 */
function annualFilings(subs, before) {
  const r = subs?.filings?.recent;
  if (!r?.form) return [];
  return r.form.map((form, i) => ({ form, filed: r.filingDate[i], period: r.reportDate[i], accn: r.accessionNumber[i], doc: r.primaryDocument[i] }))
    .filter((f) => ANNUAL.test(f.form) && f.filed < before)
    .sort((a, b) => (a.filed < b.filed ? 1 : a.filed > b.filed ? -1 : 0));
}

/**
 * The documents of a filing from its index page.
 * @param {string} html Text of the -index.htm page.
 * @returns {Array<{type: string, description: string, path: string}>} path is absolute on www.sec.gov.
 */
function parseIndex(html) {
  const out = [];
  for (const row of String(html).match(/<tr[\s>][\s\S]*?<\/tr>/gi) || []) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    const href = /href="(?:\/ix\?doc=)?(\/Archives\/[^"]+)"/i.exec(row);
    if (cells.length < 4 || !href) continue;
    const text = (s) => decode(String(s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    out.push({ type: text(cells[3]), description: text(cells[1]), path: href[1] });
  }
  return out;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', bull: '•', reg: '®', trade: '™' };
function decode(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

/** Stands between two cells of a table row in htmlToLines with wholeRows; a pattern reads it as a space. */
const CELL = '\u2003', EMPTY = '·', COVERED = '″';
const MARKS = '· empty cell; ″ the cell to the left reaches over this column too; [note 1] raised mark, no part of the amount; years, signs and units as printed';
const encode = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
// A raised "1" behind an amount would be read as its last digit. Filers write <sup> or a span moved upwards.
const raised = (html) => html.replace(/<(sup)\b[^>]*>([\s\S]*?)<\/\1\s*>|<(span|font)\b[^>]*style\s*=\s*"[^"]*(?:vertical-align:\s*super|[^-]top:\s*-\s*[\d.]+)[^"]*"[^>]*>([\s\S]*?)<\/\3\s*>/gi, (all, a, sup, b, span) => {
  const mark = decode((sup ?? span).replace(/<[^>]*>/g, '')).trim();
  return !mark || /^(st|nd|rd|th|tm|sm|®|™|℠)$/i.test(mark) || mark.length > 8 ? all : ' [note ' + encode(mark.replace(/[()]/g, '')) + ']';
});

/**
 * One table as printed: a line per row with every column in its place, nothing read into it. Who reads the pack sees what the filer printed.
 * @param {string} html One table without tables inside.
 * @returns {string} Paragraphs, the cells of a row with CELL between them.
 */
function printedTable(html) {
  const below = [], rows = html.split(/<tr\b[^>]*>/i).slice(1).map((tr) => {
    const cells = [];
    let col = 0;
    const skip = () => { while (below[col] > 0) below[col++]--; };
    for (const m of tr.matchAll(/<t[dh]\b([^>]*)>((?:(?!<\/?t[dhr]\b)[\s\S])*)/gi)) {
      skip();
      const size = (name) => Math.min(100, Math.max(1, Number((new RegExp('\\b' + name + '\\s*=\\s*["\']?(\\d+)', 'i').exec(m[1]) || [])[1]) || 1)), span = size('colspan'), down = size('rowspan');
      const text = decode(raised(m[2]).replace(/<\/(div|p|li)\s*>|<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '')).replace(/[\s\u200b]+/g, ' ').trim();
      if (text) cells.push({ col, span, text });
      if (down > 1) for (let c = col; c < col + span; c++) below[c] = down - 1;
      col += span;
    }
    skip();
    while (col < below.length) { if (below[col] > 0) below[col]--; col++; }
    // Filers put "$", "(" and ")" into cells of their own.
    const out = [];
    let before = '';
    for (const c of cells) {
      if (/^[$€£¥(\s]+$/.test(c.text)) { if (before) out.push(before); before = c; continue; }
      const last = out[out.length - 1];
      if (before) { if (/^[$(\d.—–-]/.test(c.text)) c.text = before.text + c.text; else out.push(before); before = ''; }
      if (last && /^[)%\s]+$/.test(c.text) && /[\d)—–-]$/.test(last.text) && !(c.text === '%' && /^(19|20)\d\d$/.test(last.text))) last.text += c.text; else out.push(c);
    }
    if (before) out.push(before);
    return out;
  });
  const single = new Set(rows.flat().filter((c) => c.span === 1).map((c) => c.col)), placed = rows.map((row) => {
    const at = new Map();
    for (const c of row) {
      const own = Array.from({ length: c.span }, (_, i) => c.col + i).filter((i) => single.has(i));
      (own.length ? own : [c.col]).forEach((i, n) => at.set(i, n ? COVERED : c.text));
    }
    return at;
  });
  const used = [...new Set(placed.flatMap((at) => [...at.keys()]))].sort((a, b) => a - b);
  return placed.filter((at) => at.size).map((at) => '<p>' + (at.size === 1 ? [...at.values()] : used.map((i) => at.get(i) ?? EMPTY)).map(encode).join(CELL) + '</p>').join('');
}

/**
 * The visible text of a filing document, one paragraph, table row or heading per line.
 * @param {string} html Document.
 * @param {{wholeRows?: boolean}} [options] wholeRows keeps a table row on one line even if its cells carry paragraphs of their own;
 *   otherwise a cell with an amount below 1,000 looks like a page number and is lost. An em space then stands between two cells, and the marks of
 *   MARKS say what is empty.
 * @returns {string[]} Non-empty lines.
 */
function htmlToLines(html, { wholeRows = false } = {}) {
  const visible = String(html).replace(/<ix:header[\s\S]*?<\/ix:header>/gi, ' ').replace(/<(script|style|head)[\s>][\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const text = (wholeRows ? visible.replace(/<table\b(?:(?!<table\b)[\s\S])*?<\/table\s*>/gi, printedTable) : visible)
    .replace(/\r?\n/g, ' ')
    .replace(/<\/(div|p|tr|li|h[1-6]|table)\s*>|<br\s*\/?>/gi, '\n').replace(/<\/t[dh]\s*>/gi, wholeRows ? '\u2003' : ' ')
    .replace(/<[^>]*>/g, '');
  return decode(text).split('\n').map((l) => l.replace(/[\s\u200b]+/g, (gap) => (wholeRows && gap.includes('\u2003') ? '\u2003' : ' ')).trim()).filter((l) => l && !/^(table of contents|\d{1,3}|[ivxl]{1,6}|f-\d+)$/i.test(l));
}

// Where the description starts and ends, per form. An end line is what follows the item in the form itself.
const RULES = {
  '10-K': [{ start: /^(part i\b[\s.,:—–-]*)?items?\s*1\s*(\.|:|—|–|-|\band\b|&|,|\s|$)(?!\d)(?![ab]\b)/i, end: /^(part i\b[\s.,:—–-]*)?items?\s*(1a|1b|1c|2|3)\b/i }],
  '20-F': [
    { start: /^((item\s*)?4\s*\.?\s*)?b\s*[.:)—–-]?\s*business overview\b/i, end: /^((item\s*)?4\s*\.?\s*)?c\s*[.:)—–-]?\s*organi[sz]ational structure|^item\s*(4a|5)\b/i },
    { start: /^((item\s*)?4\s*\.?\s*)?b\s*[.:)—–-]\s*overview$/i, end: /^((item\s*)?4\s*\.?\s*)?c\s*[.:)—–-]?\s*organi[sz]ational structure|^item\s*(4a|5)\b/i },
    { start: /^business overview$/i, end: /^((item\s*)?4\s*\.?\s*)?c\s*[.:)—–-]?\s*organi[sz]ational structure|^organi[sz]ational structure$|^item\s*(4a|5)\b/i },
    { start: /^item\s*4\s*[.:—–-]?\s*information on the company/i, end: /^item\s*(4a|5)\b/i },
  ],
  '40-F': [
    { start: /^((item\s*)?\d{1,2}(\.\d)?\s*[.:)]?\s*)?(narrative )?(description of (the |our )?(company[’']s )?business(es)?|business of the (company|corporation)|our business)\b.{0,40}$/i, end: /^((item\s*)?\d{1,2}\s*[.:)]?\s*)?(risk factors|dividends|description of (the )?(capital|share capital))/i },
    { start: /^((item\s*)?\d{1,2}(\.\d)?\s*[.:)]?\s*)?(general development of the business|business overview|overview of the business|corporate overview)\b.{0,40}$/i, end: /^((item\s*)?\d{1,2}\s*[.:)]?\s*)?(risk factors|dividends|description of (the )?(capital|share capital))/i },
  ],
};
const MIN_SECTION = 1500; // a table of contents entry and a "see page" reference are far shorter
const BOILER = /forward[- ]looking (statement|information)|private securities litigation reform act|safe harbor/i;
const heading = (l) => l.length <= 110 && !/[.;,:]$/.test(l);

/**
 * The longest stretch of the document that starts with the item heading and runs to the next item: a table of contents
 * entry is followed by the next entry at once and therefore never wins.
 * @param {string[]} lines Result of htmlToLines.
 * @param {string} form Filing form.
 * @returns {{state: string, lines?: string[], heading?: string}} state ok, item-heading-not-found or item-too-short.
 */
function findSection(lines, form) {
  let seen = false;
  for (const { start, end } of RULES[form.replace('/A', '').replace('10-KT', '10-K')] || []) {
    let best = null;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > 140 || !start.test(lines[i])) continue;
      seen = true;
      let j = i + 1, size = 0;
      while (j < lines.length && !(lines[j].length <= 140 && end.test(lines[j]))) size += lines[j++].length + 1;
      // A heading that no next item closes is not measured against one that is closed.
      const closed = j < lines.length;
      if (size >= MIN_SECTION && (!best || (closed && !best.closed) || (closed === best.closed && size > best.size))) best = { i, j, size, closed };
    }
    if (best) return { state: 'ok', heading: lines[best.i], lines: lines.slice(best.i + 1, best.j) };
  }
  return { state: seen ? 'item-too-short' : 'item-heading-not-found' };
}

/**
 * A row that repeats other rows: without it the split adds up to the consolidated figure and with it it does not. Only an
 * exact case is taken out (both sums within 0.1 %); anything else stays and the split is marked as not adding up.
 */
function subtotalOf(values, total) {
  const near = (a, b) => Math.abs(a - b) <= total * 0.001;
  const sum = values.reduce((a, b) => a + b, 0);
  if (values.length > 16 || sum <= total * 1.01) return -1;
  return values.findIndex((v, i) => {
    if (v <= total * 0.001 || !near(sum - v, total)) return false;
    const others = values.filter((x, j) => j !== i && x > total * 0.001);
    for (let mask = 3; mask < 1 << others.length; mask++) {
      if ((mask & (mask - 1)) && near(others.reduce((n, x, j) => (mask & (1 << j) ? n + x : n), 0), v)) return true;
    }
    return false;
  });
}

/** Cuts at the last sentence end before the limit; a text without one is cut at a word and marked. */
function cutAtSentence(text, limit) {
  if (text.length <= limit) return text;
  const head = text.slice(0, limit + 1), ends = [...head.matchAll(/[.!?]["”’)]?(?=\s|$)/g)];
  const last = ends.length ? ends[ends.length - 1] : null;
  return last && last.index > limit / 2 ? head.slice(0, last.index + last[0].length) : head.slice(0, head.lastIndexOf(' ')) + ' …';
}
const firstSentence = (l) => { const m = /^[\s\S]{40,}?[.!?](?=\s+[A-Z“"(]|$)/.exec(l); return cutAtSentence(m ? m[0] : l, 260); };

/**
 * Opening of the description and, after it, headings and first sentences of the segment part.
 * @param {string[]} section Lines of the item.
 * @param {{opening?: number, segments?: number}} [limits] Characters.
 * @returns {{opening: {state: string, text?: string}, segmentPart: {state: string, text?: string}}}
 */
function describe(section, { opening = 2500, segments = 1300 } = {}) {
  const kept = [];
  let skipping = false;
  for (const l of section) {
    if (BOILER.test(l)) { skipping = heading(l); continue; }
    if (skipping) { if (!heading(l)) continue; skipping = false; }
    kept.push(l);
  }
  // An item that opens with a list of its own sub-headings: that list is a table of contents, not the description.
  let listed = 0;
  while (listed < kept.length && heading(kept[listed])) listed++;
  if (listed >= 5 && listed < kept.length) kept.splice(0, listed);
  const text = kept.join('\n');
  if (text.length < 200) return { opening: { state: 'no-text-after-heading' }, segmentPart: { state: 'no-description' } };
  const head = cutAtSentence(text, opening);
  const rest = head.length, picked = [];
  let at = 0, first = -1;
  for (let i = 0; i < kept.length; i++) {
    at += kept[i].length + 1;
    if (at > rest && ((heading(kept[i]) && /\bsegments?\b/i.test(kept[i]) && !/competi/i.test(kept[i])) || /\b(two|three|four|five|six|seven|eight|[2-8])\s+(reportable|operating|business|reporting)?\s*(business )?segments\b/i.test(kept[i]))) { first = i; break; }
  }
  if (first < 0) return { opening: { state: 'ok', text: head }, segmentPart: { state: /\bsegments?\b/i.test(head) ? 'named-in-opening-only' : 'no-segment-part-found' } };
  let size = 0;
  for (let i = first; i < kept.length && size < segments; i++) {
    const l = kept[i];
    if (i > first && heading(l) && /^(our |segment )?(competi|human capital|employees|government regulation|regulation|intellectual property|seasonality|raw materials|available information|environmental|research and development|information about)/i.test(l)) break;
    if (/^[•●◦▪·*-]/.test(l)) continue;
    const piece = heading(l) ? l : (i === first || heading(kept[i - 1] || '')) ? firstSentence(l) : null;
    if (piece && piece.length > 2 && picked[picked.length - 1] !== piece) { picked.push(piece); size += piece.length + 1; }
  }
  return { opening: { state: 'ok', text: head }, segmentPart: { state: 'ok', text: cutAtSentence(picked.join('\n'), segments) } };
}

// --- Detail for a second reading: what the opening of the description leaves out (W17 step 5c, 23.12.2026) ---
// 91 listings stayed open because the excerpt did not carry the deciding fact: Walmart's goods groups stand in a note, the split of
// American Express between fees and interest only in the income statement, and Intel and McDonald's print no text under item 1.
const isYears = (l) => /\b(19|20)\d\d\b/.test(l) && !l.replace(/\b(19|20)\d\d\b/g, '').replace(/\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|years?|fiscal|ended|vs|change|to|and|in|millions?|thousands?|billions?|dollars?|except|per|share|data|amounts|percentages?)\b|\b\d{1,2},|[^a-z\d]/gi, '');

const NUMBER = /^[$€£¥(\s+-]*(\d[\d,. ]*|\.\d+)[)%\s]*(\[note [^\]]*\])?$|^[$€£¥\s]*[—–-]+[%\s]*$/;
/** How many cells with a number stand behind the words of a table row, or in a row without words; 0 for text, headings and lines of years. */
function numbersIn(line) {
  const cells = line.split(CELL), numbers = cells.slice(cells.findIndex((c) => /[A-Za-z]/.test(c)) + 1).filter((c) => NUMBER.test(c));
  return cells.length < 2 || isYears(line) || numbers.every((c) => /^(19|20)\d\d$/.test(c)) ? 0 : numbers.length;
}

/** Joins a label with the line of amounts that follows it. */
function joinRows(lines) {
  const out = [];
  for (const l of lines) {
    const before = out[out.length - 1];
    if (before && /[A-Za-z)]\d?$/.test(before) && before.length <= 110 && !isYears(before) && /^[$(—–\d]/.test(l) && !/[A-Za-z]{3}/.test(l) && !isYears(l)) out[out.length - 1] = before + CELL + l;
    else out.push(l);
  }
  return out;
}

const MOST_CHARS = 400;
/** Lines of a table as text. Lines of text behind its last row are no part of it; a row that is too long is named, not dropped. */
function asPrinted(found) {
  const last = found.findLastIndex((x) => x.numbers || x.line.includes(CELL));
  return found.slice(0, last + 1).map(({ line }) => (line.length > MOST_CHARS ? '[a row of ' + line.length + ' characters left out: ' + line.slice(0, 60).replaceAll(CELL, ' | ') + ' …]' : line.replaceAll(CELL, ' | ')));
}

const INCOME_HEAD = /^(the )?consolidated (income statements?|statements? of (consolidated )?(net )?(income|operations|earnings|comprehensive income|profit))|^(income statements?|statements? of (consolidated )?(income|operations|earnings))\b/i;
const INCOME_STOP = /^(provisions? (for|of) (credit|loan)|costs? (of|and)\b|costs?$|(operating |total )*(costs|expenses)\b|non-?interest expenses?|cost of|research and development|selling|compensation and benefits|gross (profit|margin)|benefits and|policyholder|operating costs)/i;

/**
 * The revenue rows of the printed income statement, from its heading to the first cost: they show whether interest, premiums or fees lead.
 * @param {string[]} lines Result of htmlToLines with wholeRows, whole document.
 * @returns {{state: string, rows?: string[]}} The lines of the table as printed, with its years, units and group headings.
 */
function incomeRows(lines) {
  const all = joinRows(lines);
  let best = null;
  for (let i = 0; i < all.length; i++) {
    if (all[i].length > 160 || !INCOME_HEAD.test(all[i]) || /^[^,]*\bof (consolidated )?comprehensive/i.test(all[i])) continue;
    // A table that corrects earlier figures lists costs and adjustments, not the revenue of the year.
    if (all.slice(i + 1, i + 4).some((l) => /as (previously|originally) reported|as (revised|restated)|adjustments?\b/i.test(l))) continue;
    const found = all[i].includes(CELL) ? [{ line: all[i], numbers: 0 }] : []; // the years can stand in the row of the heading
    let idle = 0, rows = 0;
    for (let j = i + 1; j < all.length && idle < 7 && !INCOME_STOP.test(all[j]) && !INCOME_HEAD.test(all[j]); j++) {
      if (rows === 30) { found.push({ line: '[more rows left out]', numbers: 2 }); break; }
      const numbers = numbersIn(all[j]);
      // A line of the table of contents carries one page number, a row of the statement at least two years.
      if (numbers >= 2) { rows++; idle = 0; } else idle++;
      if (numbers || all[j].includes(CELL) || all[j].length <= 110) found.push({ line: all[j], numbers });
    }
    // The statement of the whole firm beats a segment's, and only one that names revenue or income of some kind counts.
    if (!rows || !found.some((x) => !INCOME_HEAD.test(x.line) && /\b(revenues?|sales|premiums?|interest income|fees)\b/i.test(x.line))) continue;
    const whole = /consolidated/i.test(all[i]);
    if (!best || (whole && !best.whole) || (whole === best.whole && rows > best.count)) best = { rows: asPrinted(found), count: rows, whole };
  }
  return best ? { state: 'ok', rows: best.rows } : { state: 'no-revenue-rows-found' };
}

const SALES_HEAD = /\b(net sales|sales|revenues?|net revenues?)\b.{0,40}\bby\b.{0,60}\b(categor|product|merchandise|service|type|source|technology|line|group|class|solution|offering|end market|nature)|\bdisaggregat\w* .{0,30}\b(sales|revenues?)\b|\b(sales|revenues?) disaggregat|\b(percentage|percent|%) of (our |total |consolidated |net )*(sales|revenues?)\b.{0,60}\b(categor|product|merchandise|class|group)|\b(product|merchandise) (categor|mix|group)/i;
const PLACES = /geograph|\bcountr(y|ies)\b|\bregions?\b|customer location/i;

/**
 * Tables that split sales by what is sold and that carry no segment or product axis, for example the goods groups of a retailer.
 * @param {string[]} lines Result of htmlToLines with wholeRows, whole document.
 * @param {number} [limit] Most tables.
 * @returns {{state: string, tables?: Array<{title: string, rows: string[]}>}} Each split once, in the order of the document.
 */
function salesTables(lines, limit = 3) {
  const all = joinRows(lines), tables = [], seen = new Set();
  for (let i = 0; i < all.length && tables.length < limit; i++) {
    if (all[i].length > 400 || /\btax(es)?\b/i.test(all[i]) || !SALES_HEAD.test(all[i]) || PLACES.test(all[i]) || numbersIn(all[i])) continue;
    let found = [], rows = 0;
    for (let j = i + 1, idle = 0; j < all.length && idle < (rows ? 2 : 5); j++) {
      const numbers = numbersIn(all[j]), counts = numbers >= 2 || (numbers === 1 && /%/.test(all[j]));
      if (SALES_HEAD.test(all[j]) && !numbers) {
        if (rows || PLACES.test(all[j])) break;
        i = j; // the closer title says which part of the firm the table covers
        idle = 0;
        found = all[j].includes(CELL) ? [{ line: all[j], numbers: 0 }] : [];
        continue;
      }
      if (rows === 15 && counts) { found.push({ line: '[more rows left out]', numbers: 2 }); break; }
      if (counts) { rows++; idle = 0; } else idle++;
      if (numbers || all[j].includes(CELL) || all[j].length <= 110) found.push({ line: all[j], numbers });
      if (counts && /^total\b/i.test(all[j])) break;
    }
    if (rows < 3) continue;
    const texts = asPrinted(found), key = texts.join('\n');
    if (seen.has(key)) continue;
    seen.add(key);
    tables.push({ title: cutAtSentence(all[i].replaceAll(CELL, ' '), 200), rows: texts });
  }
  return tables.length ? { state: 'ok', tables } : { state: 'no-table-by-goods-found' };
}

const NATURE = /^((note\s*)?\(?\d{0,2}\)?\s*[.:—–-]*\s*)?(nature of (the |our )?(business|operations)|description of (the |our )?business|organi[sz]ation(,| and)?( the)?( nature| description)?( of)?( the)? (business|operations)|(company |business )?overview|our business|the company)\b.{0,60}$/i;
// The passage has to say what the company is or does; "the Company competes on price" does not.
const SAYS = /^.{0,90}?\b(is|are) (a|an|one of|the)\b|\b(we|company|corporation|subsidiaries|inc\.?|group)\b.{0,50}?\b(design|develop|manufacture|produce|sell|provide|operate|offer|distribute|retail|franchise|own|lease|market|explore|lend|insure)s?\b/i;

/**
 * What the company does, from a heading outside item 1: the note on the nature of the business or an overview.
 * @param {string[]} lines Result of htmlToLines with wholeRows, whole document.
 * @param {number} [limit] Characters.
 * @returns {{state: string, text?: string}} At most two passages, the note first; each starts right after its heading.
 */
function natureOfBusiness(lines, limit = 1400) {
  const found = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].length > 110 || !NATURE.test(lines[i])) continue;
    const text = [];
    for (let j = i + 1; j < lines.length && text.length < 4 && !heading(lines[j]); j++) if (!BOILER.test(lines[j]) && !numbersIn(lines[j]) && !/^(this|the following|throughout this) (discussion|section|overview|item)\b|\bcompetes? (primarily|principally|on)\b|\bis dependent (up)?on\b|\bshould be read (in conjunction|together) with\b/i.test(lines[j])) text.push(lines[j]);
    if (!text.length || text[0].length < 80 || !SAYS.test(firstSentence(text[0]))) continue;
    found.push({ note: /nature|description|organi[sz]ation/i.test(lines[i]), text: text.join('\n') });
  }
  const chosen = [...found.filter((f) => f.note).slice(0, 1), ...found.filter((f) => !f.note).slice(0, 1)];
  return chosen.length ? { state: 'ok', text: chosen.map((f) => cutAtSentence(f.text, Math.floor(limit / chosen.length))).join('\n') } : { state: 'no-such-heading-found' };
}

/**
 * The three parts a second reading gets beside the first excerpt. Every part says why it is missing.
 * @param {string[]} lines Result of htmlToLines with wholeRows, whole document.
 * @returns {{marks: string, income: object, sales: object, nature: object}} marks: what the signs in the tables mean.
 */
function detail(lines) { return { marks: MARKS, income: incomeRows(lines), sales: salesTables(lines), nature: natureOfBusiness(lines) }; }

const attr = (tag, name) => { const m = new RegExp('\\s' + name + '\\s*=\\s*"([^"]*)"').exec(tag) || new RegExp('\\s' + name + "\\s*=\\s*'([^']*)'").exec(tag); return m ? m[1] : null; };
const local = (q) => String(q).trim().split(':').pop();
const AXES = { StatementBusinessSegmentsAxis: 'segment', SegmentsAxis: 'segment', ProductOrServiceAxis: 'product', ProductsAndServicesAxis: 'product' };
const QUALIFIER = { ConsolidationItemsAxis: 'OperatingSegmentsMember', SegmentConsolidationItemsAxis: 'OperatingSegmentsMember' };
// Order is the preference when two concepts add up equally well.
const REVENUE = ['Revenues', 'Revenue', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax',
  'RevenueFromContractsWithCustomers', 'SalesRevenueNet', 'RevenuesNetOfInterestExpense', 'OperatingLeaseLeaseIncome', 'InterestAndDividendIncomeOperating', 'PremiumsEarnedNet'];

/**
 * Names that the filer gives its own members, from a label linkbase or a schema that embeds one.
 * @param {string} xml Linkbase.
 * @returns {Map<string, string>} Element name without prefix -> English standard label.
 */
function parseLabels(xml) {
  const text = String(xml || ''), locs = new Map(), labels = new Map(), out = new Map();
  for (const m of text.matchAll(/<(?:[\w.-]+:)?loc\s[^>]*>/g)) { const href = attr(m[0], 'xlink:href'), id = attr(m[0], 'xlink:label'); if (href && id) locs.set(id, href.split('#').pop().replace(/^[^_]*_/, '')); }
  for (const m of text.matchAll(/<((?:[\w.-]+:)?label)(\s[^>]*)>([^<]*)<\/\1>/g)) {
    const id = attr(m[2], 'xlink:label'), role = attr(m[2], 'xlink:role') || '';
    if (id && (/\/role\/label$/.test(role) || !labels.has(id)) && !/documentation/.test(role)) labels.set(id, decode(m[3]).replace(/\s*\[Member\]\s*$/i, '').trim());
  }
  for (const m of text.matchAll(/<(?:[\w.-]+:)?labelArc\s[^>]*>/g)) {
    const el = locs.get(attr(m[0], 'xlink:from')), label = labels.get(attr(m[0], 'xlink:to'));
    if (el && label) out.set(el, label);
  }
  return out;
}
const fromName = (el) => el.replace(/Member$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
// Geography is no part of a split by business; a member that names a country or region would mix the two.
const GEO = /^(country:|stpr:)|(^|:)(us-gaap|srt):[A-Za-z]*(Europe|Asia|America|Africa|Foreign|International|Domestic)[A-Za-z]*Member$/;

/**
 * Revenue by segment and by product of the fiscal year that ends on the period of the filing.
 * @param {string} xml XBRL instance.
 * @param {{cik: string|number, periodEnd: string, labels?: Map<string, string>}} filing
 * @returns {{segment: object, product: object, consolidated: object|null}} Each part: state ok, does-not-add-up, or why it is
 *   missing; rows with label, value and share of the consolidated figure.
 */
function revenueSplit(xml, { cik, periodEnd, labels = new Map() }) {
  const none = (state) => ({ segment: { state }, product: { state }, consolidated: null });
  if (typeof xml !== 'string' || !/<(?:[\w.-]+:)?xbrl[\s>]/.test(xml)) return none('no-xbrl-instance');
  const day = (body, name) => (new RegExp('<(?:[\\w.-]+:)?' + name + '>\\s*(\\d{4}-\\d{2}-\\d{2})').exec(body) || [])[1];
  const contexts = new Map(), units = new Map(), DAY = 86400000;
  for (const m of xml.matchAll(/<((?:[\w.-]+:)?context)(\s[^>]*)>([\s\S]*?)<\/\1>/g)) {
    const body = m[3], entity = /<(?:[\w.-]+:)?identifier[^>]*>\s*(\d+)\s*</.exec(body);
    if (!entity || Number(entity[1]) !== Number(cik) || /typedMember/.test(body)) continue;
    const start = day(body, 'startDate'), end = day(body, 'endDate');
    if (!start || !end) continue;
    const days = (Date.parse(end) - Date.parse(start)) / DAY;
    if (days < 340 || days > 380 || Math.abs(Date.parse(end) - Date.parse(periodEnd)) > 10 * DAY) continue;
    const dims = [...body.matchAll(/<(?:[\w.-]+:)?explicitMember\s[^>]*?dimension\s*=\s*["']([^"']+)["'][^>]*>\s*([^<\s]+)\s*</g)].map((d) => ({ axis: local(d[1]), member: d[2] }));
    let part = null;
    if (!dims.length) part = { kind: 'total' };
    else {
      const split = dims.filter((d) => AXES[d.axis]), rest = dims.filter((d) => !AXES[d.axis]);
      if (split.length === 1 && rest.every((d) => QUALIFIER[d.axis] === local(d.member))) part = { kind: AXES[split[0].axis], member: split[0].member, qualified: rest.length > 0 };
    }
    if (part) contexts.set(attr(m[2], 'id'), part);
  }
  for (const m of xml.matchAll(/<((?:[\w.-]+:)?unit)(\s[^>]*)>([\s\S]*?)<\/\1>/g)) {
    const cur = /<(?:[\w.-]+:)?measure[^>]*>\s*(?:[\w.-]+:)?([A-Z]{3})\s*</.exec(m[3]);
    if (cur && !/unitDenominator/.test(m[3])) units.set(attr(m[2], 'id'), cur[1]);
  }
  const facts = [];
  for (const m of xml.matchAll(new RegExp('<(?:us-gaap|ifrs-full):(' + REVENUE.join('|') + ')(\\s[^>]*?)>\\s*(-?\\d+(?:\\.\\d+)?)\\s*<', 'g'))) {
    const context = contexts.get(attr(m[2], 'contextRef')), unit = units.get(attr(m[2], 'unitRef'));
    if (context && unit) facts.push({ concept: m[1], unit, val: Number(m[3]), ...context });
  }
  if (!facts.length) return none('no-annual-revenue-fact');
  const totals = new Map();
  for (const f of facts) if (f.kind === 'total') totals.set(f.concept + '|' + f.unit, f.val);
  // The consolidated figure is the largest total among the revenue concepts: a contract-revenue subset is never the whole.
  const whole = [...totals].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
  const consolidated = whole ? { concept: whole[0].split('|')[0], unit: whole[0].split('|')[1], value: whole[1] } : null;
  const one = (kind) => {
    const mine = facts.filter((f) => f.kind === kind);
    if (!mine.length) return { state: 'no-fact-with-this-axis-alone' };
    if (!consolidated) return { state: 'no-consolidated-revenue' };
    const options = [];
    for (const qualified of [false, true]) for (const concept of REVENUE) {
      const members = new Map();
      for (const f of mine) if (f.concept === concept && f.qualified === qualified && f.unit === consolidated.unit && !GEO.test(f.member) && !/Elimination|Intersegment|Reconcil/i.test(local(f.member))) members.set(f.member, f.val);
      if (!members.size) continue;
      const names = [...members.keys()], at = subtotalOf([...members.values()], consolidated.value);
      const subtotal = at < 0 ? null : names[at];
      if (subtotal) members.delete(subtotal);
      const sum = [...members.values()].reduce((a, b) => a + b, 0);
      options.push({ concept, qualified, members, ratio: sum / consolidated.value, subtotal });
    }
    if (!options.length) return { state: 'only-eliminations-or-regions-or-other-currency' };
    const exact = (o) => Math.abs(o.ratio - 1) <= 0.01;
    // A split that adds up wins, then the one that comes closest; ties keep the order above.
    const best = options.find(exact) || options.slice().sort((a, b) => Math.abs(a.ratio - 1) - Math.abs(b.ratio - 1))[0];
    const rows = [...best.members].sort((a, b) => b[1] - a[1]).map(([member, value]) => ({ label: labels.get(local(member)) || fromName(local(member)), value, share: Math.round((value / consolidated.value) * 1000) / 1000 }));
    return { state: exact(best) ? 'ok' : 'does-not-add-up', concept: best.concept, operatingSegmentsQualifier: best.qualified || undefined, sumShare: Math.round(best.ratio * 1000) / 1000, subtotalLeftOut: best.subtotal ? labels.get(local(best.subtotal)) || fromName(local(best.subtotal)) : undefined, rows };
  };
  return { segment: one('segment'), product: one('product'), consolidated };
}

/**
 * Keeps one pack within its size: rows first, then the segment text, then the opening. The detail of a second reading is never cut.
 * @param {object} pack Pack with description, segmentPart and revenue.
 * @param {number} [limit] Characters of the written JSON.
 * @returns {object} The same pack, cut where needed and marked.
 */
function fitPack(pack, limit = 5000) {
  const size = () => JSON.stringify(pack).length;
  for (const max of [12, 8]) for (const part of [pack.revenue?.segment, pack.revenue?.product]) {
    if (size() > limit && part?.rows?.length > max) { part.rowsLeftOut = (part.rowsLeftOut || 0) + part.rows.length - max; part.rows = part.rows.slice(0, max); }
  }
  for (const [key, min] of [['segmentPart', 500], ['description', 1500]]) {
    const over = size() - limit, text = pack[key]?.text;
    if (over > 0 && text && text.length > min) { pack[key].text = cutAtSentence(text, Math.max(min, text.length - over - 20)); pack[key].cut = true; }
  }
  return pack;
}

module.exports = { annualFilings, parseIndex, htmlToLines, findSection, describe, detail, incomeRows, salesTables, natureOfBusiness, parseLabels, revenueSplit, fitPack };
