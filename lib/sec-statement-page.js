'use strict';
/**
 * lib/sec-statement-page.js: reads the printed statements of one filing from SEC's rendered pages (W17, shadow).
 *
 * SEC renders every statement of an XBRL filing as a page R<n>.htm and lists the pages in FilingSummary.xml. Each row carries its
 * concept and the label the filer prints. companyfacts does not say where a figure stands: a segment total from the notes and the
 * line of the income statement look the same there. These pages tell them apart.
 */
const text = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const MAX_PAGES = 4; // a joint filing prints the statements of several registrants

/**
 * The statement pages of a filing.
 * @param {string} xml FilingSummary.xml.
 * @returns {{income: string[], cash: string[], balance: string[], names: Object<string, string>}} File names of the income statements, cash flow statements and balance sheets, in filing order, and their titles.
 */
function statementPages(xml) {
  const all = [], names = {};
  for (const [, report] of xml.matchAll(/<Report\b[^>]*>([\s\S]*?)<\/Report>/g)) {
    const of = (tag) => text((report.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>')) || ['', ''])[1]);
    const file = of('HtmlFileName'), name = of('ShortName');
    if (!/^R\d+\.htm$/.test(file) || of('MenuCategory') !== 'Statements' || /parenthetical/i.test(name)) continue;
    all.push({ file, name }); names[file] = name;
  }
  const cash = all.filter((p) => /cash\s*flow/i.test(p.name));
  const profit = all.filter((p) => !cash.includes(p) && /operations|income|earnings|loss|profit|distributable/i.test(p.name) && !/balance sheet|financial (condition|posit\w*on)|equity|deficit|capital|changes in/i.test(p.name.replace(/income and (changes in|equity)/i, '')));
  const own = profit.filter((p) => !/comprehensive/i.test(p.name) || /operations|earnings|(net )?(income|loss|\(loss\)|\(losses\)) (and|&) (other )?comprehensive|income statement/i.test(p.name));
  const balance = all.filter((p) => !cash.includes(p) && /balance sheet|financial (condition|posit\w*on)|statements? of condition|assets and liabilities|assets, liabilities/i.test(p.name) && !/changes in|comprehensive/i.test(p.name));
  // A statement of comprehensive income alone counts only where a registrant has no other: none at all, or fewer than cash flow statements (joint filings).
  const file = (p) => p.file, enough = own.length >= Math.max(1, cash.length);
  return { income: (enough ? own : profit).slice(0, MAX_PAGES).map(file), cash: cash.slice(0, MAX_PAGES).map(file), balance: balance.slice(0, MAX_PAGES).map(file), names };
}

/** A printed cell as a number in the page's unit, or null. */
function printed(cell) {
  const m = cell.match(/^\(?[^\d(]{0,4}\(?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)\)?/);
  if (!m || /[A-Za-z]{3}/.test(cell.replace(/USD|CAD|EUR|GBP/g, ''))) return null;
  const v = Number(m[1].replace(/,/g, ''));
  return cell.includes('(') || /^\s*-/.test(cell) ? -v : v;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/**
 * The key of a printed column: month of the end, where a day up to the 15th belongs to the month before (as SEC's data sets round), and length in months.
 * @param {string} end Period end YYYY-MM-DD. @param {number} months Length in months, 0 for a balance date.
 * @returns {string} For example "202609|3".
 */
function columnKey(end, months) {
  let y = Number(end.slice(0, 4)), m = Number(end.slice(5, 7));
  if (Number(end.slice(8, 10)) <= 15) { m--; if (!m) { m = 12; y--; } }
  return y + String(m).padStart(2, '0') + '|' + months;
}

const CODES = new Set(Intl.supportedValuesOf('currency'));
/**
 * The currency a page or column heading names: its code ("USD ($)", "CAD $", in a column also "CAD" alone), 'mixed' for several, 'unnamed' for
 * a sign that is not the bare dollar sign and has no code beside it ("€", "C$"), null when it names none ("$ in Millions").
 */
function currencyIn(heading, column) {
  const codes = [...heading.matchAll(/(?<![A-Za-z])([A-Z]{3})(\s?\([^)A-Za-z]{1,4}\)|\s?\p{Sc})?(?![A-Za-z])/gu)].filter((m) => m[2] || (column && CODES.has(m[1]))).map((m) => m[1]);
  const known = codes.filter((c) => CODES.has(c)), named = new Set(known.length ? known : codes); // "NET ($) - USD ($)"
  if (named.size) return named.size > 1 ? 'mixed' : [...named][0];
  const signs = [...heading.matchAll(/([A-Za-z]{0,2})(\p{Sc})/gu)].filter((m) => m[1] || m[2] !== '$');
  return !signs.length ? null : signs.every((m) => /^US?\$$/.test(m[0])) ? 'USD' : 'unnamed';
}
/** The columns of a page from its heading rows: a key for each amount column of the whole registrant, null for any other column; currencies names what the column headings say. */
function columnsOf(html) {
  const lengths = [];
  let dates = [];
  for (const [, tr] of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    const heads = [...tr.matchAll(/<th\b([^>]*)>([\s\S]*?)<\/th>/g)].filter((m) => !/class="tl"/.test(m[1])).map((m) => ({ span: Number((m[1].match(/colspan="(\d+)"/) || [0, 1])[1]), text: text(m[2]), note: /^(\[[^\]]*\][\s,]*)+$/.test(text(m[2])) }));
    if (!heads.length) break;
    const dated = heads.map((h) => { const d = h.text.match(/^(?:\w+ )??([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}), (\d{4})(.*)$/); const m = d ? MONTHS.indexOf(d[1].toLowerCase()) : -1; return m < 0 ? null : { end: d[3] + '-' + String(m + 1).padStart(2, '0') + '-' + d[2].padStart(2, '0'), rest: d[4] }; });
    if (dated.some(Boolean)) { dates = heads.map((h, i) => dated[i] && { ...dated[i], at: heads.slice(0, i).reduce((a, x) => a + x.span, 0), own: !/[A-Za-z]{4}/.test(dated[i].rest.replace(/shares?|USD|\/|\$|\b[A-Za-z]+(_[A-Za-z]+)+\b/g, '')) }).filter((_d, i) => !heads[i].note); break; }
    for (const h of heads) { const m = h.text.match(/^(\d+) Months? Ended/i); for (let i = 0; i < h.span; i++) lengths.push(m ? Number(m[1]) : null); }
  }
  // Each date heads one amount column; a note column hangs on it by colspan and takes a place under the length above. A name joined by "_" is a unit
  // of the filer (Red Rock Resorts' "Casino_Property"), no part of the firm. A date without a length beside others with one is a day (nVent's balance sheet).
  const columns = dates.map((d) => (!d || !d.own ? null : !lengths.length ? columnKey(d.end, 0) : columnKey(d.end, lengths[d.at] || 0)));
  return { columns, currencies: dates.filter((_d, i) => columns[i]).map((d) => currencyIn(d.rest, true)) };
}

/**
 * The rows of one statement page.
 * @param {string} html A page R<n>.htm.
 * @returns {{title: string, unit: number, currency: (string|null), rows: Array<{concept: string, label: string, values: Array<number|null>, member: boolean}>, columns: Array<string|null>}} unit is the
 *   factor of the printed amounts; currency the one of all amount columns, 'mixed' or null when the page names none; member marks rows below an axis heading (a part, not the total), axis names it and part is the printed heading.
 */
function readPage(html) {
  const rows = [];
  let member = false, axis = null, part = null, title = null;
  for (const [, tr] of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    if (title === null) { const head = tr.match(/<th\b[^>]*class="tl"[^>]*>([\s\S]*?)<\/th>/); if (head) title = text(head[1]); }
    const def = tr.match(/defref_([A-Za-z0-9.-]+)_([^'"\s)]+)/);
    if (!def) continue;
    const cells = [...tr.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)].filter((m) => !/class="(fn|th)"/.test(m[1])).map((m) => text(m[2]));
    if (def[0].includes('=')) { member = true; axis = def[1] + '_' + def[2].split('=')[0]; part = cells[0] || ''; continue; }
    rows.push({ concept: def[1] + ':' + def[2], label: cells[0] || '', values: cells.slice(1).map(printed), member, ...(member && { axis, part }) });
  }
  if (title === null || !rows.length) throw new Error('[sec-page] no statement table');
  // "USD ($) shares in Thousands, $ in Millions": the unit of the amounts stands directly behind a currency sign, not behind "shares".
  const scale = title.match(/[^\s)] in (Billions|Millions|Thousands)(?=\s|,|$)/gi)?.find((m) => !/^s /i.test(m)), unit = !scale ? 1 : { b: 1e9, m: 1e6, t: 1e3 }[scale.slice(5, 6).toLowerCase()];
  const { columns, currencies } = columnsOf(html), named = [...new Set((currencies.length ? currencies : [null]).map((c) => c || currencyIn(title)))];
  return { title, unit, currency: named.length > 1 ? 'mixed' : named[0], rows, columns };
}

/** What the row must be called, and words that make it another figure (pre-tax income, earnings before interest and taxes, net revenue). */
const NAMED = Object.freeze({
  OperatingIncomeLoss: { is: /operating|from (?!continuing|discontinued)(\w+ )?operations/i, not: /before|pre-?tax|segment|non-?operating/i },
  GrossProfit: { is: /gross\W+(profit|margin|income|loss|earnings)|(revenues?|sales),? (less|minus|net of|in excess of) .*cost/i, not: /before|transaction/i },
});
const MINORITY = /non-?\s?controlling|minorit/i;
const MINORITY_SHARE = /:(Net)?IncomeLoss\w*AttributableTo\w*NoncontrollingInterest|:MinorityInterest$/;
const NET_INCOME = /\bnet\W+(\(?loss\)?\W+)?(and\W+)?(income|earnings|loss|profit)/i;
const PARENTS = /attribut|available (to|for)|applicable to|controlling interest|\b(inc|corp|corporation|plc|ltd)\b/i;
const SEPARATE = /software|intangible/i, NOT_A_PURCHASE = /proceeds|received|sales? of|dispos|business|compan(y|ies)|net of cash acquired|amorti[sz]|impair|accru|payable|non-?cash/i;
const GAAP = 'us-gaap:';

/**
 * What the printed statements of one filing say about the lines that companyfacts cannot place. A row counts only when it prints a
 * figure this filing reports for the whole registrant, so that a subsidiary's statement in a joint filing or a segment never answers.
 * @param {{income: object[], cash: object[]}} pages Pages of readPage. @param {function(string): number[]} filed Undimensioned values of a us-gaap concept in this filing.
 * @returns {{operatingIncome: object, grossProfit: object, netIncome: object, capex: object}} Each { ok, reason, label }; capex carries the separate lines.
 */
function judgeStatement(pages, filed) {
  const prints = (page, row) => !row.member && row.concept.startsWith(GAAP) && row.values.some((v) => v !== null && filed(row.concept.slice(GAAP.length)).some((f) => Math.abs(Math.abs(v * page.unit) - Math.abs(f)) <= 0.5 * page.unit + 1e-6 * Math.abs(f)));
  const find = (list, concept) => { for (const page of list) for (const row of page.rows) if (row.concept === GAAP + concept && prints(page, row)) return { page, row }; return null; };
  // Some filers print the parent's profit under another concept; the figure and a name that says net income are then what counts.
  const profit = () => {
    const same = (page, row) => !row.member && row.values.some((v) => v !== null && filed('NetIncomeLoss').some((f) => Math.abs(v * page.unit - f) <= 0.5 * page.unit + 1e-6 * Math.abs(f)));
    for (const fits of [(row) => row.concept === GAAP + 'NetIncomeLossAvailableToCommonStockholdersBasic', (row) => NET_INCOME.test(row.label)]) for (const page of pages.income) for (const row of page.rows) if (fits(row) && same(page, row)) return { page, row };
    return null;
  };
  const line = (concept) => {
    const hit = find(pages.income, concept);
    if (!hit) return { ok: false, reason: 'not-on-statement', label: null };
    return NAMED[concept].is.test(hit.row.label) && !NAMED[concept].not.test(hit.row.label) ? { ok: true, reason: null, label: hit.row.label } : { ok: false, reason: 'label-names-another-line', label: hit.row.label };
  };
  return { operatingIncome: line('OperatingIncomeLoss'), grossProfit: line('GrossProfit'), netIncome: parentLine(find(pages.income, 'NetIncomeLoss') || profit()), capex: separateLines(pages.cash, find, prints) };
}

/** Whether NetIncomeLoss is the parent's share: its label says so, no minority shares in the profit, or the profit before minorities stands beside it, larger or smaller by just those. */
function parentLine(hit) {
  if (!hit) return { ok: false, reason: 'not-on-statement', label: null };
  const { page, row } = hit, label = row.label;
  if (PARENTS.test(label) && !MINORITY.test(label.replace(/controlling and non-?controlling/i, ''))) return { ok: true, reason: null, label };
  const minority = page.rows.filter((o) => !o.member && (MINORITY.test(o.label) || MINORITY_SHARE.test(o.concept)) && !/before|including/i.test(o.label) && !/ProfitLoss$|IncludingPortion|BeforeIncomeTaxes|EquitySecurities/.test(o.concept) && o.values.some((v) => v));
  if (!minority.length) return { ok: true, reason: null, label };
  // The step from the profit before minorities to this row has to be the minorities themselves, not discontinued operations.
  const differs = (o) => o.values.some((v, i) => { const step = Math.abs(v - row.values[i]), parts = minority.map((m) => m.values[i] || 0); return v !== null && Number.isFinite(row.values[i]) && step > 0 && [...parts, parts.reduce((a, b) => a + b, 0)].some((m) => m && Math.abs(step - Math.abs(m)) <= 1e-6 * Math.abs(v)); });
  if (page.rows.some((o) => !o.member && /:ProfitLoss$|IncludingPortionAttributable/.test(o.concept) && differs(o))) return { ok: true, reason: null, label };
  return { ok: false, reason: 'profit-before-minorities', label, minority: minority[0].label };
}

/** Purchases of software or intangible assets that the investing section prints beside the purchases of property, plant and equipment. */
function separateLines(cash, find, prints) {
  const hit = ['Operating', 'Investing'].flatMap((k) => ['', 'ContinuingOperations'].map((c) => find(cash, 'NetCashProvidedByUsedIn' + k + 'Activities' + c))).find(Boolean);
  if (!hit) return { ok: false, reason: 'cash-flow-statement-not-read', lines: [] };
  const { rows } = hit.page, at = (name) => rows.findIndex((o) => !o.member && [name, name + 'ContinuingOperations'].includes(o.concept.replace(GAAP, '')));
  const from = at('NetCashProvidedByUsedInOperatingActivities'), to = at('NetCashProvidedByUsedInInvestingActivities'), end = to > from ? to : rows.length;
  const lines = rows.slice(from + 1, end).filter((o) => !o.member && o.concept !== GAAP + 'PaymentsToAcquirePropertyPlantAndEquipment' && SEPARATE.test(o.label + ' ' + o.concept) && !NOT_A_PURCHASE.test(o.label) && o.values.some((v) => v));
  return lines.length ? { ok: false, reason: 'separate-software-or-intangibles-line', lines: lines.map((o) => ({ concept: o.concept, label: o.label })) } : { ok: true, reason: null, lines: [] };
}

const STANDARD_PREFIX = /^(us-gaap.*|srt|dei|ifrs.*|ecd|cyd|country|currency|exch|invest|naics|sic|stpr)$/;
/**
 * The pages of one filing with the filer's own concepts named "own:X", as SEC's data sets name them (scripts/sec-statement-sets.js); a page writes the
 * prefix of the filing's own schema (apmd:X). Without one name for both, a corrected filing read from pages would seem to lack the row, and a later
 * change of such a row would not be seen. Only when exactly one prefix of the filing is no standard one; otherwise every name stays as printed.
 * @param {Array<{rows: Array<{concept: string}>}>} statements All statements read from the pages of one filing. @returns {object[]} The same statements.
 */
function ownConcepts(statements) {
  const prefix = (r) => r.concept.slice(0, r.concept.indexOf(':')), rows = statements.flatMap((s) => s.rows), own = new Set(rows.map(prefix).filter((p) => !STANDARD_PREFIX.test(p)));
  if (own.size === 1) for (const r of rows) if (own.has(prefix(r))) r.concept = 'own' + r.concept.slice(r.concept.indexOf(':'));
  return statements;
}

module.exports = { statementPages, ownConcepts, readPage, columnKey, judgeStatement };
