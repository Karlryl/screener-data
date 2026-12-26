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

/**
 * The visible text of a filing document, one paragraph, table row or heading per line.
 * @param {string} html Document.
 * @returns {string[]} Non-empty lines.
 */
function htmlToLines(html) {
  const text = String(html)
    .replace(/<ix:header[\s\S]*?<\/ix:header>/gi, ' ').replace(/<(script|style|head)[\s>][\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\r?\n/g, ' ')
    .replace(/<\/(div|p|tr|li|h[1-6]|table)\s*>|<br\s*\/?>/gi, '\n').replace(/<\/t[dh]\s*>/gi, ' ')
    .replace(/<[^>]*>/g, '');
  return decode(text).split('\n').map((l) => l.replace(/[\s ​]+/g, ' ').trim()).filter((l) => l && !/^(table of contents|\d{1,3}|[ivxl]{1,6}|f-\d+)$/i.test(l));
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
 * Keeps one pack within its size: rows first, then the segment text, then the opening.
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

module.exports = { annualFilings, parseIndex, htmlToLines, findSection, describe, parseLabels, revenueSplit, fitPack };
