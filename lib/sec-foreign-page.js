'use strict';
/**
 * lib/sec-foreign-page.js: reads the statement pages R<n>.htm of a foreign filing with every column in its own currency (W17, shadow).
 *
 * lib/sec-statement-page.js reads the US filings and knows one currency for a page. A foreign filer often prints a last column in US dollars for the
 * reader's convenience, and the heading may give each currency another unit ("¥ in Millions, $ in Thousands"). Here every amount column
 * carries its currency, its exact last day and its length; a column or a row whose unit is not certain is dropped, never guessed.
 */
const { monthOf } = require('./sec-foreign-statements.js');

const text = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const CODES = new Set(Intl.supportedValuesOf('currency'));

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const SCALE = { billions: 1e9, millions: 1e6, thousands: 1e3 };
const TAXONOMY = { 'ifrs-full': 'ifrs', 'us-gaap': 'us-gaap', srt: 'srt', dei: 'dei' }; // any other prefix is the filer's own, as in the data sets

/**
 * Which statement a page is, from its name. The reader decides by the rows, this only spares it pages.
 * @param {string} name ShortName of the page.
 * @returns {string|null} Kind as in the data sets; null for a statement of changes in equity.
 */
function kindOf(name) {
  if (/cash\s*flow/i.test(name)) return 'cash';
  if (/balance sheet|financial (condition|posit\w*on)|statements? of condition/i.test(name)) return 'balance';
  if (/changes in|(shareholders|stockholders|owners|members)\W* ?(equity|deficit)|statements? of equity/i.test(name)) return null;
  if (/com\w*hensive/i.test(name)) return 'comprehensive';
  return /income|operations|earnings|profit|loss/i.test(name) ? 'income' : 'unclassified';
}

/**
 * The statement pages a filing names, in filing order.
 * @param {string} xml FilingSummary.xml.
 * @returns {Array<{file: string, name: string, report: number, kind: string}>} kind as in the data sets: income, comprehensive, cash, balance or unclassified.
 */
function foreignPages(xml) {
  const out = [];
  for (const [, report] of xml.matchAll(/<Report\b[^>]*>([\s\S]*?)<\/Report>/g)) {
    const of = (tag) => text((report.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>')) || ['', ''])[1]), file = of('HtmlFileName'), name = of('ShortName'), kind = kindOf(name);
    if (/^R\d+\.htm$/.test(file) && of('MenuCategory') === 'Statements' && !/parenthetical/i.test(name) && kind) out.push({ file, name, report: Number(file.slice(1, -4)), kind });
  }
  return out;
}

/** The currencies a heading names with their signs: "CNY (¥) ¥ / shares" gives [["CNY", "¥"]]. */
const currenciesIn = (heading) => [...heading.matchAll(/(?<![A-Za-z])([A-Z]{3})(?: \(([^)\s]{1,4})\))?(?![A-Za-z])/g)].filter((m) => CODES.has(m[1])).map((m) => [m[1], m[2] || m[1]]);

/** The last day of the month a period belongs to, as SEC's data sets give it. */
function monthEnd(day) {
  const month = monthOf(day);
  return month + '-' + String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()).padStart(2, '0');
}

/** The amount columns of a page, in printed order: { day, months, unit } or null for a column of a part of the firm or without a currency. */
function columnsOf(html, title) {
  const lengths = [], fromTitle = [...new Set(currenciesIn(title.replace(/^[\s\S]*(?= - [A-Z]{3})/, '')).map((c) => c.join('|')))];
  let heads = [];
  for (const [, tr] of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = [...tr.matchAll(/<th\b([^>]*)>([\s\S]*?)<\/th>/g)].filter((m) => !/class="tl"/.test(m[1])).map((m) => ({ span: Number((m[1].match(/colspan="(\d+)"/) || [0, 1])[1]), text: text(m[2]) }));
    if (!row.length) break;
    if (row.some((h) => /[A-Z][a-z]{2}\. \d{1,2}, \d{4}/.test(h.text))) { heads = row; break; }
    for (const h of row) { const m = h.text.match(/^(\d+) Months? Ended/i); for (let i = 0; i < h.span; i++) lengths.push(m ? Number(m[1]) : null); }
  }
  let at = 0;
  return heads.map((h) => { const x = { ...h, at }; at += h.span; return x; }).filter((h) => !/^(\[[^\]]*\][\s,]*)+$/.test(h.text)).map((h) => {
    const d = h.text.match(/^([A-Z][a-z]{2})\. (\d{1,2}), (\d{4})(.*)$/), month = d ? MONTHS.indexOf(d[1].toLowerCase()) : -1;
    if (month < 0) return null;
    const own = currenciesIn(d[4]), unit = own.length ? own : fromTitle.map((c) => c.split('|'));
    if (/[A-Za-z]/.test(d[4].replace(/\[[^\]]*\]|(?<![A-Za-z])[A-Z]{3}( \([^)\s]{1,4}\))?(?![A-Za-z])|\S{0,4} \/ shares|shares/g, '')) || unit.length !== 1) return null;
    return { day: d[3] + '-' + String(month + 1).padStart(2, '0') + '-' + d[2].padStart(2, '0'), months: lengths.length ? lengths[h.at] || 0 : 0, unit: unit[0][0], sign: unit[0][1] };
  });
}

/** A printed amount without its unit, or null: "$ (1,234.5)" is -1234.5. */
function printed(cell) {
  const m = cell.replace(/\[[^\]]*\]/g, '').trim().match(/^[^\d()-]{0,5}(\(?)\s*(-?)[^\d()-]{0,5}(\d[\d,]*(?:\.\d+)?|\.\d+)\)?$/);
  return !m ? null : (m[1] || m[2] ? -1 : 1) * Number(m[3].replace(/,/g, ''));
}

/**
 * The rows of one statement page in the shape of the data sets.
 * @param {string} html A page R<n>.htm.
 * @returns {{rows: Array<{concept: string, label: string, cells: Array<[string, number, string, number]>}>, days: Object<string, string>}|{reason: string}}
 *   cells: [month end, months, currency, value in full]; the value carries the sign of the print. days: month end|months -> exact last day. Or why the page is not read.
 */
function readForeignPage(html) {
  const head = html.match(/<th\b[^>]*class="tl"[^>]*>([\s\S]*?)<\/th>/);
  if (!head) return { reason: 'no-statement-table' };
  const title = text(head[1]), columns = columnsOf(html, title), used = columns.filter(Boolean);
  if (!used.length) return { reason: 'no-column-with-a-period-and-a-currency' };
  const signs = new Map();
  for (const c of used) (signs.get(c.sign) || signs.set(c.sign, new Set()).get(c.sign)).add(c.unit);
  const scales = new Map();
  for (const [, sign, word] of title.matchAll(/(\S+) in (Billions|Millions|Thousands)(?=,|\s|$)/g)) if (sign !== 'shares') (scales.get(sign) || scales.set(sign, new Set()).get(sign)).add(SCALE[word.toLowerCase()]);
  if ([...signs.values()].some((s) => s.size > 1) || [...scales.values()].some((s) => s.size > 1)) return { reason: 'unit-not-certain' };
  // A unit whose sign no column carries belongs to nobody here, unless there is only one unit and one currency on the page.
  const scaleOf = (c) => (scales.has(c.sign) ? [...scales.get(c.sign)][0] : 1);
  if ([...scales.keys()].some((s) => !signs.has(s)) && ![...scales.keys()].some((s) => signs.has(s))) return { reason: 'unit-not-certain' };
  const types = new Map([...html.matchAll(/id="defref_([^"]+)"([\s\S]*?)Data Type:<\/strong><\/td>\s*<td>([^<]*)</g)].map((m) => [m[1], m[3].trim()]));
  const rows = [], days = {};
  let odd = 0;
  for (const [, tr] of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    const def = tr.match(/'defref_([A-Za-z0-9.-]+)_([^'"\s)]+)'/);
    if (!def) { if (/class="rh"/.test(tr) || /defref_[^']*=/.test(tr)) break; continue; }
    if (def[2].includes('=')) break; // below an axis heading stand parts of the firm
    const type = types.get(def[1] + '_' + def[2]) || '', share = /perShareItemType$/i.test(type);
    const tds = [...tr.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)].filter((m) => !/class="(fn|th)"/.test(m[1])).map((m) => text(m[2]));
    const row = { concept: (TAXONOMY[def[1]] || 'own') + ':' + def[2], label: (tds[0] || '').replace(/ \| (\(per share\)|shares)$/, ''), cells: [] };
    if (!/Abstract$/.test(def[2]) && tds.length - 1 !== columns.length) { odd++; continue; }
    if (/monetaryItemType$/i.test(type) || share) columns.forEach((c, i) => {
      const v = c && printed(tds[i + 1] || '');
      if (v === null || v === undefined) return;
      const end = monthEnd(c.day);
      days[end + '|' + c.months] = c.day; row.cells.push([end, c.months, c.unit, share ? v : Number((v * scaleOf(c)).toPrecision(15))]);
    });
    if (!/Abstract$/.test(def[2])) rows.push(row);
  }
  if (odd) return { reason: 'columns-do-not-fit-the-heading' };
  return rows.length ? { rows, days } : { reason: 'no-rows' };
}

module.exports = { foreignPages, readForeignPage, kindOf };
