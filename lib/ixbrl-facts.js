'use strict';
/**
 * lib/ixbrl-facts.js: the tagged numbers of one inline XBRL report, and one figure out of them (W17, France). Pure, no network.
 *
 * House rule: a figure exists only when tagged rows prove it. Sign, scale and the number format are applied exactly as declared; anything not understood empties the
 * figure and says why. Two different values for one element, period and unit empty it too, also when they only differ by rounding.
 */
const { scan, decode } = require('./xml-scan.js');
const IX = /^http:\/\/www\.xbrl\.org\/(2013|2008)\/inlineXBRL$/, XBRLI = 'http://www.xbrl.org/2003/instance', XSI = 'http://www.w3.org/2001/XMLSchema-instance';
const IXT = /^http:\/\/www\.xbrl\.org\/inlineXBRL\/transformation\/\d{4}-\d\d-\d\d$/, IFRS = /^https?:\/\/xbrl\.ifrs\.org\/taxonomy\/\d{4}-\d\d-\d\d\/ifrs-full$/, LEI_SCHEME = 'http://standards.iso.org/iso/17442';
const DAY = 864e5, dayOf = (s) => (/^\d{4}-\d\d-\d\d$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s ? s : null);
const fail = (code, detail) => Object.assign(new Error('[ixbrl-facts] ' + code + (detail ? ': ' + detail : '')), { code });

/** Number formats of the transformation registries that are read: thousands marks allowed, then the decimal mark. */
const DOT = { groups: /[,\s\u00a0\u202f\u2009']/g, mark: '.' }, COMMA = { groups: /[.\s\u00a0\u202f\u2009']/g, mark: ',' };
const FORMATS = { __proto__: null, 'num-dot-decimal': DOT, numdotdecimal: DOT, numcommadot: DOT, numspacedot: DOT, 'num-comma-decimal': COMMA, numcommadecimal: COMMA, numdotcomma: COMMA, numspacecomma: COMMA };
const ZERO = new Set(['fixed-zero', 'zerodash', 'numdash']);

/**
 * The printed text as an exact number. @param {{text: string, format: string|null, scale: string|null, sign: string|null}} f Printed text, local name of the format ('' = unknown one), attributes.
 * @returns {{value: number}|{fault: string}} Never a guess: an unknown format, sign or text is a fault.
 */
function numberOf({ text, format, scale, sign }) {
  if (format === '') return { fault: 'number-format-not-known' };
  if (format && ZERO.has(format)) return { value: 0 };
  const rule = format === null ? { groups: /(?!)/g, mark: '.' } : FORMATS[format];
  if (!rule) return { fault: 'number-format-not-known' };
  const t = text.trim();
  // A thousands mark stands between digits only; whatever is left must be one plain number.
  if (!/^\d/.test(t) && !(t[0] === rule.mark && /\d/.test(t[1] || ''))) return { fault: 'number-not-readable' };
  const m = new RegExp('^(\\d*)(?:\\' + rule.mark + '(\\d+))?$').exec(t.replace(rule.groups, ''));
  if (!m || !/\d$/.test(t)) return { fault: 'number-not-readable' };
  if (scale !== null && !/^[+-]?\d{1,2}$/.test(scale)) return { fault: 'scale-not-readable' };
  if (sign !== null && sign !== '-') return { fault: 'sign-not-readable' };
  const value = Number((m[1] || '0') + (m[2] ? '.' + m[2] : '') + 'e' + Number(scale ?? 0)); // one conversion of the exact decimal text, no multiplication
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return { fault: 'number-not-readable' };
  return { value: sign === '-' && value ? -value : value };
}

/**
 * All tagged numbers of a report. @param {string} xhtml Text of the report.
 * @returns {{leis: string[], facts: object[], dimensional: number}} Legal entity identifiers of the contexts; facts without a dimension; number of facts that carry one.
 *   A fact: element (standard name, or null), company (name of an element of the company's own), start, end (null for a day), unit, value or fault, decimals, label (first cell of its table row), hidden, id, at.
 */
function readReport(xhtml) {
  const contexts = new Map(), units = new Map(), raw = [], open = [], rows = [], leis = new Set();
  let context = null, unit = null, field = null, hidden = 0, sets = 0;
  scan(xhtml, {
    open({ ns, local, attrs, resolve, at }) {
      if (ns === XBRLI) {
        if (local === 'context') { if (contexts.has(attrs.id)) throw fail('context-twice'); contexts.set(attrs.id, context = { dimension: false }); }
        else if (local === 'unit') { if (units.has(attrs.id)) throw fail('unit-twice'); units.set(attrs.id, unit = { measures: [], divide: false }); }
        else if (local === 'divide' && unit) unit.divide = true;
        else if (context && (local === 'segment' || local === 'scenario')) context.dimension = true;
        else if (['identifier', 'startDate', 'endDate', 'instant', 'measure', 'forever'].includes(local)) field = { local, text: '', scheme: attrs.scheme, resolve };
        return;
      }
      if (ns && IX.test(ns)) {
        if (local === 'hidden') hidden++;
        if (local === 'header') sets++;
        if (local === 'nonFraction') {
          const [p, name] = String(attrs.name).split(':'), space = resolve(p), [fp, fn] = attrs.format === undefined ? [] : attrs.format.split(':');
          let nil = false;
          for (const k in attrs) if (k.endsWith(':nil') && resolve(k.slice(0, -4)) === XSI) nil = /^(true|1)$/.test(attrs[k]);
          const f = { space, name, printed: attrs.name, contextRef: attrs.contextRef, unitRef: attrs.unitRef, scale: attrs.scale ?? null, sign: attrs.sign ?? null, decimals: attrs.decimals ?? null, target: attrs.target,
            format: attrs.format === undefined ? null : IXT.test(resolve(fp) || '') ? fn : '', nil, hidden: hidden > 0, row: rows.at(-1) || null, id: attrs.id ?? null, at, text: '' };
          raw.push(f); open.push(f);
        }
      }
      if (local === 'tr') rows.push({ label: '', cell: null });
      else if ((local === 'td' || local === 'th') && rows.length) rows.at(-1).cell = '';
    },
    close({ ns, local }) {
      if (ns === XBRLI) {
        if (local === 'context') context = null; else if (local === 'unit') unit = null;
        else if (field && field.local === local) {
          const v = decode(field.text)?.trim() ?? '';
          if (local === 'measure' && unit) { const [p, n] = v.includes(':') ? v.split(':') : ['', v]; unit.measures.push([field.resolve(p), n]); }
          else if (context && local === 'identifier') { context.lei = field.scheme === LEI_SCHEME ? v : null; }
          else if (context) context[local] = v;
          field = null;
        }
        return;
      }
      if (ns && IX.test(ns)) { if (local === 'hidden') hidden--; else if (local === 'nonFraction') open.pop(); }
      const row = rows.at(-1);
      if (local === 'tr') rows.pop();
      else if ((local === 'td' || local === 'th') && row?.cell != null) { if (!row.label && /\p{L}{2}/u.test(row.cell)) row.label = (decode(row.cell) ?? '').replace(/\s+/g, ' ').trim().slice(0, 200); row.cell = null; }
    },
    text(run) {
      if (field) field.text += run;
      for (const f of open) f.text += run;
      const row = rows.at(-1);
      if (row?.cell != null && row.cell.length < 1000) row.cell += run;
    },
  });
  if (!sets) throw fail('no-tagged-report');
  const facts = [];
  let dimensional = 0;
  for (const f of raw) {
    const c = contexts.get(f.contextRef), u = units.get(f.unitRef);
    if (!c || !u) throw fail('fact-without-context-or-unit', f.printed);
    if (f.target !== undefined) continue; // belongs to another report inside the same file
    if (c.dimension) { dimensional++; continue; }
    if (!c.lei) throw fail('entity-without-lei');
    leis.add(c.lei);
    const text = decode(f.text), money = !u.divide && u.measures.length === 1 && u.measures[0][0] === 'http://www.xbrl.org/2003/iso4217' && /^[A-Z]{3}$/.test(u.measures[0][1]);
    const n = f.nil ? { fault: 'tagged-as-empty' } : text === null ? { fault: 'number-not-readable' } : numberOf({ ...f, text });
    const end = c.instant !== undefined ? c.instant : c.endDate, standard = IFRS.test(f.space || '');
    facts.push({ element: standard ? f.name : null, company: standard ? null : f.printed, start: c.startDate === undefined ? null : dayOf(c.startDate), end: dayOf(end ?? ''), instant: c.instant !== undefined,
      unit: money ? u.measures[0][1] : null, ...n, decimals: f.decimals, label: f.row?.label || null, hidden: f.hidden, id: f.id, at: f.at, printed: text?.trim() ?? null, scale: f.scale });
  }
  return { leis: [...leis], facts, dimensional };
}

const length = (start, end) => Math.round((Date.parse(end) - Date.parse(start)) / DAY) + 1, isYear = (start, end) => { const n = length(start, end); return n >= 357 && n <= 378; };

/**
 * The financial year of a report and the year before it, from the periods of the given elements only. @param {object[]} facts Facts of readReport. @param {string[]} elements Standard elements that carry a year.
 * @returns {{start: string, end: string, before: {start: string, end: string}|null}|null} Null when no year is tagged; `before` is null when no year of normal length ends the day before.
 */
function yearsOf(facts, elements) {
  const spans = new Map();
  for (const f of facts) if (elements.includes(f.element) && f.start && f.end && isYear(f.start, f.end)) spans.set(f.start + f.end, { start: f.start, end: f.end });
  const all = [...spans.values()].sort((a, b) => (a.end < b.end ? 1 : a.end > b.end ? -1 : 0));
  if (!all.length || (all[1] && all[1].end === all[0].end)) return null;
  const eve = new Date(Date.parse(all[0].start) - DAY).toISOString().slice(0, 10), before = all.filter((s) => s.end === eve);
  return { ...all[0], before: before.length === 1 ? before[0] : null };
}

/**
 * One figure. @param {object[]} facts Facts of readReport. @param {string} element Standard element name. @param {{start: string, end: string}|null} span The period.
 * @returns {{value: number, unit: string, fact: object}|{value: null, reason: string}} The one value every tagged row of this element and period gives, or why there is none.
 */
function figureOf(facts, element, span) {
  const no = (reason) => ({ value: null, reason });
  if (!span) return no('year-before-not-in-the-report');
  const same = facts.filter((f) => f.element === element && !f.instant && f.start === span.start && f.end === span.end);
  if (!same.length) return no('element-not-tagged');
  const seen = same.filter((f) => !f.hidden);
  if (!seen.length) return no('tagged-only-in-the-hidden-part');
  const bad = same.find((f) => f.fault);
  if (bad) return no(bad.fault);
  if (same.some((f) => !f.unit)) return no('unit-is-not-a-currency');
  if (new Set(same.map((f) => f.unit)).size > 1) return no('several-currencies');
  const values = [...new Set(same.map((f) => f.value))];
  if (values.length > 1) {
    const slack = (f) => (/^-?\d+$/.test(f.decimals || '') ? 0.5 * 10 ** -Number(f.decimals) : 0), low = Math.max(...same.map((f) => f.value - slack(f))), high = Math.min(...same.map((f) => f.value + slack(f)));
    return no(low <= high ? 'two-values-that-differ-by-rounding' : 'two-different-values');
  }
  const fact = seen.find((f) => f.label) || seen[0];
  return { value: fact.value, unit: fact.unit, fact };
}

const ANCHOR = 'http://www.esma.europa.eu/xbrl/esef/arcrole/wider-narrower', LINK = 'http://www.xbrl.org/2003/linkbase', XLINK = 'http://www.w3.org/1999/xlink';
/**
 * Elements of the company's own that it anchored to standard ones. Anchoring only ever says "wider" or "narrower", never "the same", so it explains an empty cell and fills none.
 * @param {string[]} definitions Texts of the definition linkbases. @returns {Array<{wider: string, narrower: string}>} Pairs of element ids as in the schemas, such as ifrs-full_Revenue.
 */
function anchorsOf(definitions) {
  const out = [];
  for (const xml of definitions) {
    let locs = new Map(), arcs = [];
    scan(xml, {
      open({ ns, local, attrs, resolve }) {
        if (ns !== LINK) return;
        const x = { __proto__: null };
        for (const k in attrs) { const i = k.indexOf(':'); if (i > 0 && resolve(k.slice(0, i)) === XLINK) x[k.slice(i + 1)] = attrs[k]; }
        if (local === 'definitionLink') { locs = new Map(); arcs = []; } else if (local === 'loc') locs.set(x.label, String(x.href).split('#')[1]);
        else if (local === 'definitionArc' && x.arcrole === ANCHOR) arcs.push([x.from, x.to]);
      },
      close({ ns, local }) { if (ns === LINK && local === 'definitionLink') for (const [a, b] of arcs) if (locs.get(a) && locs.get(b)) out.push({ wider: locs.get(a), narrower: locs.get(b) }); },
    });
  }
  return out;
}

module.exports = { readReport, numberOf, yearsOf, figureOf, anchorsOf };
