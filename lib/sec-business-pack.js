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
const CELL = '\u2003', EMPTY = '·', COVERED = '″', ABOVE = '^', PIECES = '¦', ALONE = ' [raised]';
/** Lines of their own around the rows of a table, so that a row is never taken from the next one. */
const TABLE = '\uE7A0', TABLE_END = '\uE7A1', isBorder = (l) => l === TABLE || l === TABLE_END;
const NEXT_TABLE = '[next table]';
const NOT_COPIED = '[a table left out: it could not be copied whole]';
const MARKS = '· empty cell; ″ the cell to the left reaches over this column too; ^ the cell above reaches down to this row; [note 1] raised mark, no part of the amount; 12 [raised] printed higher and alone in its cell, an amount or a note; ¦ printed in two pieces, what follows can be a note; [next table] a table without rows of amounts ended here, only its lines of words are shown; [… left out] rows that are missing here; years, signs and units as printed';
const encode = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const attribute = (tag, name) => { const m = new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s"\'>]+))', 'i').exec(tag); return m ? decode(m[1] ?? m[2] ?? m[3]) : ''; };

/** Where the element ends whose opening tag ends at from: [start, end] of its closing tag, null when it is never closed. */
function closing(html, name, from) {
  const tags = new RegExp('<(/?)' + name + '\\b[^>]*>', 'gi');
  tags.lastIndex = from;
  for (let depth = 1, m; (m = tags.exec(html));) { if (m[0].endsWith('/>')) continue; depth += m[1] ? -1 : 1; if (!depth) return [m.index, tags.lastIndex]; }
  return null;
}

/** What a style sheet inside the document says about each class. */
function classStyles(html) {
  const out = new Map();
  for (const block of html.match(/<style\b[\s\S]*?<\/style\s*>/gi) || []) for (const m of block.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]*)\{([^}]*)\}/g)) for (const c of m[1].matchAll(/\.([\w-]+)/g)) out.set(c[1], (out.get(c[1]) || '') + ';' + m[2]);
  return out;
}
const LIFTS = { 'vertical-align': /^(?:super|text-top|\+?[\d.]*[1-9][\d.]*\s*(?:pt|px|em|ex|rem|%))/i, top: /^-\s*[\d.]*[1-9]/, bottom: /^\+?[\d.]*[1-9]/ };
/** Whether a tag moves its text upwards. Its own style decides; rules of its classes only where all of them say the same, because which one wins is not worked out here. */
function lifts(tag, styles) {
  const own = attribute(tag, 'style'), sheet = attribute(tag, 'class').split(/\s+/).map((c) => styles.get(c) || '').join(';');
  const values = (css, name) => [...css.matchAll(new RegExp('(?:^|[;\\s])' + name + '\\s*:\\s*([^;]+)', 'gi'))].map((m) => m[1].trim());
  return Object.entries(LIFTS).some(([name, up]) => {
    if (name === 'bottom' && !/position\s*:\s*relative/i.test(own + ';' + sheet)) return false;
    const said = values(own, name).slice(-1), all = said.length ? said : values(sheet, name);
    return all.length > 0 && all.every((v) => up.test(v));
  });
}
/** Sets raised marks apart: a raised "1" behind an amount would be read as its last digit. Filers write <sup> or move a span upwards. */
function raised(html, styles) {
  const open = /<(sup|span|font|small|a)\b([^>]*)>/gi;
  let out = '', from = 0;
  for (let m; (m = open.exec(html));) {
    if (m[0].endsWith('/>')) continue;
    if (m[1].toLowerCase() !== 'sup' && !lifts(m[2], styles)) continue;
    const end = closing(html, m[1], open.lastIndex);
    if (!end) continue;
    const mark = decode(html.slice(open.lastIndex, end[0]).replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
    // An ordinal, a trade mark, a currency sign or an amount that is printed a little higher stays what it is.
    if (!mark || mark.length > 8 || /^(st|nd|rd|th|tm|sm|®|™|℠|[$€£¥%])$/i.test(mark) || /\d{3}|\d[.,]\d/.test(mark)) continue;
    // Nothing beside it in the cell: it can be the amount itself.
    const alone = /^\d+$/.test(mark) && /^[\s$€£¥()%]*$/.test(decode((html.slice(0, m.index) + html.slice(end[1])).replace(/<[^>]*>/g, '')));
    out += html.slice(from, m.index) + (alone ? mark + ALONE : ' [note ' + encode(mark.replace(/\)\s*\(/g, ',').replace(/[()]/g, '')) + ']');
    from = open.lastIndex = end[1];
  }
  return out + html.slice(from);
}
/** The text of a cell. Two digits from two pieces of the page are kept apart by a sign: the second can be a note that nothing marks as one. */
function cellText(html, styles) {
  let out = '';
  // Every piece is decoded before its ends are looked at: "&#49;" is a digit too.
  for (const piece of raised(html, styles).replace(/<\/(div|p|li)\s*>|<br\s*\/?>/gi, ' ').split(/<[^>]*>/)) { const text = decode(piece); out += (/\d$/.test(out) && /^\d/.test(text) ? PIECES : '') + text; }
  return out.replace(/[\s\u200b]+/g, ' ').trim();
}
const digitsOf = (text) => text.replace(/\D/g, '');

/**
 * One table as printed: a line per row with every column in its place, nothing read into it. Who reads the pack sees what the filer printed.
 * @param {string} html One table without tables inside. @param {Map<string, string>} styles Result of classStyles.
 * @returns {string|null} Paragraphs, the cells of a row with CELL between them; null when a digit of the table is missing in them or stands elsewhere.
 */
function printedTable(html, styles) {
  const below = [], rows = html.split(/<tr\b[^>]*>/i).slice(1).map((tr) => {
    const cells = [];
    let col = 0;
    const skip = () => { for (; below[col]?.rows > 0; col++) { const b = below[col]; b.rows--; if (b.first) cells.push({ col, span: b.span, text: ABOVE }); } };
    for (const m of tr.matchAll(/<t[dh]\b([^>]*)>((?:(?!<\/?t[dhr]\b)[\s\S])*)/gi)) {
      skip();
      const size = (name) => parseInt(attribute(m[1], name), 10), span = Math.min(1000, Math.max(1, size('colspan') || 1)), rowspan = size('rowspan'), text = cellText(m[2], styles);
      if (text) cells.push({ col, span, text });
      const down = rowspan === 0 ? Infinity : rowspan > 0 ? rowspan : 1; // 0: down to the end of the group
      if (down > 1) for (let c = col; c < col + span; c++) below[c] = { rows: down - 1, first: c === col && !!text, span };
      col += span;
    }
    for (; col < below.length; col++) skip();
    if (/<\/?(thead|tbody|tfoot)\b/i.test(tr)) below.length = 0; // no cell reaches out of its group of rows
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
  // A row of one text needs no columns, a row of one amount does.
  const printed = placed.filter((at) => at.size).map((at) => (at.size === 1 && !NUMBER.test([...at.values()][0]) ? [...at.values()] : used.map((i) => at.get(i) ?? EMPTY)));
  if (digitsOf(printed.flat().join('')) !== digitsOf(decode(html.replace(/<[^>]*>/g, '')))) return null;
  return printed.map((cells) => '<p>' + cells.map(encode).join(CELL) + '</p>').join('');
}

/** Puts every table of a document into paragraphs with borders around them, or a line that says that it is missing. */
function copyTables(html, styles) {
  const open = /<table\b[^>]*>/gi;
  let out = '', from = 0;
  for (let m; (m = open.exec(html));) {
    const start = open.lastIndex, end = m[0].endsWith('/>') ? null : closing(html, 'table', start);
    if (!end) continue; // never closed: its cells become text without columns, and no row is read from that
    const inner = html.slice(start, end[0]);
    let copy = null;
    if (!/<table\b/i.test(inner)) copy = printedTable(inner, styles);
    else {
      // A table around tables is a frame. If it holds amounts of its own, nobody knows here beside which inner cell they stand.
      let own = '', at = 0;
      const tables = /<table\b[^>]*>/gi;
      for (let t; (t = tables.exec(inner));) { const e = closing(inner, 'table', tables.lastIndex); if (!e) { at = -1; break; } own += inner.slice(at, t.index); at = tables.lastIndex = e[1]; }
      own += at < 0 ? '' : inner.slice(at);
      const amount = own.split(/<\/?t[dhr]\b[^>]*>/i).some((c) => /\d/.test(c) && NUMBER.test(cellText(c, styles)));
      out += html.slice(from, m.index) + '<br>' + (at < 0 || amount ? '<p>' + NOT_COPIED + '</p>' : '<p>' + copyTables(inner, styles) + '</p>');
      from = open.lastIndex = end[1];
      continue;
    }
    out += html.slice(from, m.index) + '<br>' + (copy === null ? '<p>' + NOT_COPIED + '</p>' : copy && '<p>' + TABLE + '</p>' + copy + '<p>' + TABLE_END + '</p>');
    from = open.lastIndex = end[1];
  }
  return out + html.slice(from);
}

/**
 * The visible text of a filing document, one paragraph, table row or heading per line.
 * @param {string} html Document.
 * @param {{wholeRows?: boolean}} [options] wholeRows keeps a table row on one line even if its cells carry paragraphs of their own;
 *   otherwise a cell with an amount below 1,000 looks like a page number and is lost. An em space then stands between two cells, the marks of
 *   MARKS say what is empty, and each table stands between two border lines (TABLE, TABLE_END).
 * @returns {string[]} Non-empty lines.
 */
function htmlToLines(html, { wholeRows = false } = {}) {
  const visible = String(html).replace(/<ix:header[\s\S]*?<\/ix:header>/gi, ' ').replace(/<(script|style|head)[\s>][\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const text = (wholeRows ? copyTables(visible.replace(/[\uE7A0\uE7A1]/g, ' '), classStyles(String(html))) : visible)
    .replace(/\r?\n/g, ' ')
    .replace(/<\/(div|p|tr|li|h[1-6]|table)\s*>|<br\s*\/?>/gi, '\n').replace(/<\/t[dh]\s*>/gi, ' ')
    .replace(/<[^>]*>/g, '');
  let inside = false;
  return decode(text).split('\n').map((l) => l.replace(/[\s\u200b]+/g, (gap) => (wholeRows && gap.includes(CELL) ? CELL : ' ')).trim()).filter((l) => {
    if (wholeRows && isBorder(l)) { inside = l === TABLE; return true; }
    return l && (inside || !/^(table of contents|\d{1,3}|[ivxl]{1,6}|f-\d+)$/i.test(l));
  });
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

const NUMBER = /^[$€£¥(\s+-]*(\d[\d,. ¦]*|\.\d+)[)%\s]*[¹²³⁰⁴-⁹]*\s*(\[(note [^\]]*|raised)\]\s*)*[)%\s]*$|^[$€£¥\s]*[—–-]+[%\s]*$/;
/** How many cells with a number stand behind the words of a table row, or in a row without words; 0 for text, headings and lines of years. */
function numbersIn(line) {
  const cells = line.split(CELL), numbers = cells.slice(cells.findIndex((c) => /[A-Za-z]/.test(c.replace(/\[note [^\]]*\]/g, ''))) + 1).filter((c) => NUMBER.test(c));
  return cells.length < 2 || isYears(line) || numbers.every((c) => /^(19|20)\d\d$/.test(c)) ? 0 : numbers.length;
}

const MOST_CHARS = 400;
/** Lines of a table as text. Lines of text behind its last row are no part of it; a row that is too long is named, not dropped. */
function asPrinted(found) {
  const last = found.findLastIndex((x) => x.numbers || x.line.includes(CELL));
  return found.slice(0, last + 1).map(({ line }) => (line.length > MOST_CHARS ? '[a row of ' + line.length + ' characters left out: ' + line.slice(0, 60).replaceAll(CELL, ' | ') + ' …]' : line.replaceAll(CELL, ' | ')));
}

const INCOME_HEAD = /^(the )?consolidated (and combined )?(income statements?|statements? of (consolidated )?(net )?(income|operations|earnings|comprehensive income|profit))|^(income statements?|statements? of (consolidated )?(income|operations|earnings))\b/i;
const INCOME_STOP = /^(provisions? (for|of) (credit|loan)|costs? (of|and)\b|costs?$|(operating |total )*(costs|expenses)\b|non-?interest expenses?|cost of|research and development|selling|compensation and benefits|gross (profit|margin)|benefits and|policyholder|operating costs)/i;

const MORE = { line: '[more rows left out]', numbers: 2 };
/**
 * The rows that stand under a heading, never from two tables: up to the end of the table with the first row of amounts, or to what ends them before.
 * @param {string[]} all Result of htmlToLines with wholeRows. @param {number} at The line of the heading.
 * @param {{most: number, patience: number, counts: function(string, number): boolean, stops: function(string, number): (string|null), last?: function(string): boolean}} rule
 *   most rows; lines without amounts before the first row; which lines are rows; which line ends them, given the rows so far, with a word for it; which row is the last one.
 * @returns {{found: Array<{line: string, numbers: number}>, rows: number, end: string, next: number}} end: end-of-table, more-rows-left-out or the word of stops; next: line at which it ended.
 */
function rowsUnder(all, at, { most, patience, counts, stops, last = () => false }) {
  const found = [], take = (line, own = inside) => found.push({ line, numbers: numbersIn(line), own });
  // A table that ends before its first row of amounts leaves its lines of words here, for the unit they may name, none with an amount or a year in a column, and a line that says so.
  const leave = () => { const all = found.splice(0), kept = all.filter((x) => !x.own || x.line.split(CELL).every((c, _, cells) => !NUMBER.test(c) && (cells.length === 1 || !/\d/.test(c)))); found.push(...kept.map((x) => ({ ...x, own: false })), ...(all.some((x) => x.own) ? [{ line: NEXT_TABLE, numbers: 0, own: false }] : [])); };
  let begin = at, rows = 0, idle = 0;
  while (begin >= 0 && !isBorder(all[begin])) begin--;
  let inside = all[begin] === TABLE;
  // A heading inside the table: the years and units of that table stand above it.
  if (inside) { for (let j = begin + 1; j < at && !counts(all[j], numbersIn(all[j])); j++) take(all[j]); take(all[at]); }
  const tableGoesOn = (j) => { for (; inside && j < all.length && !isBorder(all[j]); j++) if (numbersIn(all[j])) return true; return false; };
  let j = at + 1;
  for (; j < all.length; j++) {
    const line = all[j];
    if (isBorder(line)) { if (rows) return { found, rows, end: 'end-of-table', next: j }; leave(); inside = line === TABLE; continue; }
    const numbers = numbersIn(line), word = stops(line, rows);
    if (word) { if (rows && word === 'more-rows-left-out') found.push(MORE); return { found, rows, end: word, next: j }; }
    if (counts(line, numbers)) { if (rows === most) { found.push(MORE); return { found, rows, end: 'more-rows-left-out', next: j }; } rows++; } else if (!rows && ++idle >= patience) break;
    if (inside || line.length <= 110) take(line);
    if (rows && last(line)) { if (!tableGoesOn(j + 1)) return { found, rows, end: 'end-of-table', next: j }; found.push(MORE); return { found, rows, end: 'more-rows-left-out', next: j }; }
  }
  return { found, rows, end: 'end-of-document', next: j };
}

/**
 * The revenue rows of the printed income statement, from its heading to the first cost: they show whether interest, premiums or fees lead.
 * @param {string[]} all Result of htmlToLines with wholeRows, whole document.
 * @returns {{state: string, end?: string, rows?: string[]}} The lines of the table as printed, with its years, units and group headings; end: where they stop
 *   (first-cost, end-of-table, more-rows-left-out).
 */
function incomeRows(all) {
  let best = null;
  for (let i = 0; i < all.length; i++) {
    if (all[i].length > 160 || !INCOME_HEAD.test(all[i]) || /^[^,]*\bof (consolidated )?comprehensive/i.test(all[i])) continue;
    // A table that corrects earlier figures lists costs and adjustments, not the revenue of the year.
    if (all.slice(i + 1, i + 6).filter((l) => !isBorder(l)).slice(0, 3).some((l) => /as (previously|originally) reported|as (revised|restated)|adjustments?\b/i.test(l))) continue;
    // A line of the table of contents carries one page number, a row of the statement at least two years.
    const { found, rows, end } = rowsUnder(all, i, { most: 30, patience: 7, counts: (l, n) => n >= 2, stops: (l) => (INCOME_STOP.test(l) ? 'first-cost' : INCOME_HEAD.test(l) ? 'next-statement' : null) });
    // The statement of the whole firm beats a segment's, and only one that names revenue or income of some kind counts.
    if (!rows || !found.some((x) => !INCOME_HEAD.test(x.line) && /\b(revenues?|sales|premiums?|interest income|fees)\b/i.test(x.line))) continue;
    const whole = /consolidated/i.test(all[i]);
    if (!best || (whole && !best.whole) || (whole === best.whole && rows > best.count)) best = { rows: asPrinted(found), end, count: rows, whole };
  }
  return best ? { state: 'ok', end: best.end, rows: best.rows } : { state: 'no-revenue-rows-found' };
}

const SALES_HEAD = /\b(net sales|sales|revenues?|net revenues?)\b.{0,40}\bby\b.{0,60}\b(categor|product|merchandise|service|type|source|technology|line|group|class|solution|offering|end market|nature)|\bdisaggregat\w* .{0,30}\b(sales|revenues?)\b|\b(sales|revenues?) disaggregat|\b(percentage|percent|%) of (our |total |consolidated |net )*(sales|revenues?)\b.{0,60}\b(categor|product|merchandise|class|group)|\b(product|merchandise) (categor|mix|group)/i;
const PLACES = /geograph|\bcountr(y|ies)\b|\bregions?\b|customer location/i;

/**
 * Tables that split sales by what is sold and that carry no segment or product axis, for example the goods groups of a retailer.
 * @param {string[]} all Result of htmlToLines with wholeRows, whole document.
 * @param {number} [limit] Most tables.
 * @returns {{state: string, tables?: Array<{title: string, end: string, rows: string[]}>}} Each split once, in the order of the document; end as in incomeRows.
 */
function salesTables(all, limit = 3) {
  const tables = [], seen = new Set(), title = (l) => SALES_HEAD.test(l) && !numbersIn(l);
  for (let i = 0; i < all.length && tables.length < limit; i++) {
    // A long paragraph is a title only right above its table.
    if ((all[i].length > 400 && all[i + 1] !== TABLE) || /\btax(es)?\b/i.test(all[i]) || !title(all[i]) || PLACES.test(all[i])) continue;
    const read = rowsUnder(all, i, { most: 15, patience: 5, counts: (l, n) => n >= 2 || (n === 1 && /%/.test(l)), stops: (l, rows) => (title(l) ? (rows ? 'more-rows-left-out' : 'closer-title') : null), last: (l) => /^total\b/i.test(l) });
    if (read.rows < 3) continue; // also when a closer title follows: that one says which part of the firm the table covers
    const texts = asPrinted(read.found), key = texts.join('\n');
    if (seen.has(key)) continue;
    seen.add(key);
    tables.push({ title: cutAtSentence(all[i].replaceAll(CELL, ' '), 200), end: read.end, rows: texts });
  }
  return tables.length ? { state: 'ok', tables } : { state: 'no-table-by-goods-found' };
}

const NATURE = /^((note\s*)?\(?\d{0,2}\)?\s*[.:—–-]*\s*)?(nature of (the |our )?(business|operations)|description of (the |our )?business|organi[sz]ation(,| and)?( the)?( nature| description)?( of)?( the)? (business|operations)|(company |business )?overview|our business|the company)\b.{0,60}$/i;
// The passage has to say what the company is or does; "the Company competes on price" does not.
const SAYS = /^.{0,90}?\b(is|are) (a|an|one of|the)\b|\b(we|company|corporation|subsidiaries|inc\.?|group)\b.{0,50}?\b(design|develop|manufacture|produce|sell|provide|operate|offer|distribute|retail|franchise|own|lease|market|explore|lend|insure)s?\b/i;

/**
 * What the company does, from a heading outside item 1: the note on the nature of the business or an overview.
 * @param {string[]} all Result of htmlToLines with wholeRows, whole document.
 * @param {number} [limit] Characters.
 * @returns {{state: string, text?: string}} At most two passages, the note first; each starts right after its heading.
 */
function natureOfBusiness(all, limit = 1400) {
  const found = [], lines = all.filter((l) => !isBorder(l));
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
