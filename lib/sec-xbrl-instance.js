'use strict';
/**
 * lib/sec-xbrl-instance.js: reads the XBRL instance of one filing into the shape of SEC companyfacts (W17, shadow).
 *
 * For some filers, mostly those that file one report together with a subsidiary, companyfacts leaves out whole reports. The
 * instance document in the filing's folder is the same official source. Only facts of the consolidated filer itself are taken:
 * its own CIK as the context's entity, and no dimension (a subsidiary, a segment and a share class are dimensions).
 */
const UNIT = /<(?:[\w.-]+:)?measure[^>]*>\s*(?:([\w.-]+):)?([\w.-]+)\s*</; // xbrli is often the default namespace, so shares come with and without a prefix
const attr = (tag, name) => { const m = new RegExp('\\s' + name + '\\s*=\\s*"([^"]*)"').exec(tag) || new RegExp('\\s' + name + "\\s*=\\s*'([^']*)'").exec(tag); return m ? m[1] : null; };
const measure = (text) => { const m = UNIT.exec(text || ''); return !m ? null : m[1] && m[1].toLowerCase() === 'iso4217' ? m[2] : (!m[1] || m[1].toLowerCase() === 'xbrli') && m[2] === 'shares' ? 'shares' : null; };

/**
 * The periods and units of an instance, by the ids its facts refer to.
 * @param {string} xml Text of the instance document. @param {string} cik The filer; contexts of another entity or with a dimension are left out.
 * @returns {{contexts: Map<string, {start?: string, end: string}>, units: Map<string, string>}} Context id -> period, unit id -> unit name.
 */
function readFrame(xml, cik) {
  const contexts = new Map(), units = new Map();
  for (const m of xml.matchAll(/<((?:[\w.-]+:)?context)(\s[^>]*)>([\s\S]*?)<\/\1>/g)) {
    const body = m[3], entity = /<(?:[\w.-]+:)?identifier[^>]*>\s*(\d+)\s*</.exec(body);
    if (!entity || Number(entity[1]) !== Number(cik) || /<(?:[\w.-]+:)?(segment|scenario)[\s>]/.test(body)) continue;
    const day = (name) => (new RegExp('<(?:[\\w.-]+:)?' + name + '>\\s*(\\d{4}-\\d{2}-\\d{2})').exec(body) || [])[1];
    const instant = day('instant'), start = day('startDate'), end = day('endDate');
    if (instant) contexts.set(attr(m[2], 'id'), { end: instant }); else if (start && end) contexts.set(attr(m[2], 'id'), { start, end });
  }
  for (const m of xml.matchAll(/<((?:[\w.-]+:)?unit)(\s[^>]*)>([\s\S]*?)<\/\1>/g)) {
    const ratio = /<(?:[\w.-]+:)?unitNumerator>([\s\S]*?)<\/(?:[\w.-]+:)?unitNumerator>[\s\S]*?<(?:[\w.-]+:)?unitDenominator>([\s\S]*?)<\//.exec(m[3]);
    const name = ratio ? [measure(ratio[1]), measure(ratio[2] + '<')] : [measure(m[3])];
    if (name.every(Boolean)) units.set(attr(m[2], 'id'), name.join('/'));
  }
  return { contexts, units };
}

/**
 * The us-gaap facts of the filer in one instance document.
 * @param {string} xml Text of the instance document.
 * @param {{cik: string, accn: string, form: string, filed: string}} filing The filing the instance belongs to.
 * @returns {{concepts: Object<string, Object<string, object[]>>, facts: number, contradictions: number}} Concept -> unit -> facts as in
 *   companyfacts, each marked with route 'filing-instance'. Two figures of one context that differ by more than their stated
 *   precision are both kept, so that every reader sees the contradiction. An amendment without a figure of the filer itself, and
 *   a report that tags its cover page only, are read, and empty.
 */
function readInstance(xml, { cik, accn, form, filed }) {
  if (typeof xml !== 'string' || !/<(?:[\w.-]+:)?xbrl[\s>]/.test(xml)) throw new Error('[sec-instance] no XBRL instance: ' + accn);
  if (!/<\/(?:[\w.-]+:)?xbrl>\s*$/.test(xml)) throw new Error('[sec-instance] breaks off: ' + accn); // what is missing could be the figures
  const root = /<(?:[\w.-]+:)?xbrl\s[^>]*>/.exec(xml)[0];
  const ns = /xmlns:([\w.-]+)\s*=\s*["']https?:\/\/fasb\.org\/us-gaap\/[^"']+["']/.exec(root);
  // An amendment that only adds a cover page or exhibits carries dei facts and no statement: nothing to read, not an error.
  if (!ns) { if (/xmlns:dei\s*=/.test(root)) return { concepts: {}, facts: 0, contradictions: 0 }; throw new Error('[sec-instance] neither us-gaap nor dei namespace: ' + accn); }
  const { contexts, units } = readFrame(xml, cik);
  const best = new Map();
  let contradictions = 0, tagged = 0;
  for (const m of xml.matchAll(new RegExp('<' + ns[1].replace(/[.-]/g, '\\$&') + ':(\\w+)(\\s[^>]*?)>([^<]*)<', 'g'))) {
    tagged++;
    const context = contexts.get(attr(m[2], 'contextRef')), unit = units.get(attr(m[2], 'unitRef')), text = m[3].trim();
    if (!context || !unit || !/^[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?$/.test(text)) continue;
    const decimals = attr(m[2], 'decimals'), digits = decimals === 'INF' ? 99 : Number(decimals ?? 0), fact = { ...context, val: Number(text), accn, form, filed, route: 'filing-instance' };
    const key = m[1] + '|' + unit + '|' + (context.start || '') + '|' + context.end, list = best.get(key) || best.set(key, []).get(key);
    const twin = list.find((x) => Math.abs(x.fact.val - fact.val) <= 0.5 * 10 ** -Math.min(x.digits, digits) * 1.0001);
    if (!twin) { if (list.length) contradictions++; list.push({ digits, fact, concept: m[1], unit }); } else if (digits > twin.digits) { twin.digits = digits; twin.fact = fact; }
  }
  const concepts = Object.create(null); // element names come from outside
  let facts = 0;
  for (const list of best.values()) for (const { fact, concept, unit } of list) { ((concepts[concept] = concepts[concept] || {})[unit] = concepts[concept][unit] || []).push(fact); facts++; }
  // Until August 2022 funds tagged the cover page only: not one us-gaap figure of anybody beside the cover of this filer.
  const coverOnly = !tagged && [...xml.matchAll(/<dei:EntityCentralIndexKey(?:\s[^>]*)?>\s*(\d+)\s*</g)].some((m) => Number(m[1]) === Number(cik));
  if (!facts && !coverOnly && !/\/A$/.test(form)) throw Object.assign(new Error('[sec-instance] no fact of CIK ' + Number(cik) + ' without a dimension: ' + accn), { code: 'NO_OWN_FACTS' });
  return { concepts, facts, contradictions };
}

const SHEET = new Set(['Assets', 'Liabilities', 'LiabilitiesAndStockholdersEquity', 'StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'PartnersCapital', 'MembersEquity']);
const PERIOD = new Set(['NetIncomeLoss', 'ProfitLoss', 'NetCashProvidedByUsedInOperatingActivities', 'Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'OperatingIncomeLoss', 'IncomeLossFromContinuingOperations']);
const REPORT_DAY_TOL = 10, FILED_WITHIN = 200, dayNo = (d) => Date.parse(d) / 86400000;

/**
 * Which filings companyfacts holds as reports: with an amount of the balance sheet and one of the income or cash flow statement for the filing's own
 * report day. The number of a filing also stands beside a single note, the pay table of an amendment or a year of comparison (Tanger, Uniti).
 * @param {object} companyfacts SEC companyfacts of one CIK, or null.
 * @returns {function({accn: string, reportDate?: string, filed: string}): boolean} SEC's list sometimes gives another day for the report day (Sonic
 *   Automotive); a day up to 200 days before the filing day counts as the report's own too.
 */
function heldReports(companyfacts) {
  const days = new Map();
  for (const [concept, node] of Object.entries(companyfacts?.facts?.['us-gaap'] || {})) {
    const sheet = SHEET.has(concept);
    if (!sheet && !PERIOD.has(concept)) continue;
    for (const rows of Object.values(node.units || {})) for (const f of rows) if (!!f.start !== sheet) { const d = days.get(f.accn) || days.set(f.accn, [new Set(), new Set()]).get(f.accn); d[sheet ? 0 : 1].add(f.end); }
  }
  return ({ accn, reportDate, filed }) => {
    const own = (day) => (reportDate && Math.abs(dayNo(day) - dayNo(reportDate)) <= REPORT_DAY_TOL) || (dayNo(filed) >= dayNo(day) && dayNo(filed) - dayNo(day) <= FILED_WITHIN), [sheets, periods] = days.get(accn) || [[], []];
    return [...sheets].some((d) => own(d) && periods.has(d));
  };
}

/**
 * Companyfacts with the facts of filings it leaves out, whole or in part; a filing it holds as a report stays as it is, and no fact comes in twice.
 * @param {object} companyfacts SEC companyfacts of one CIK; it is not changed.
 * @param {Array<{accn: string, filed?: string, reportDate?: string, concepts: object}>} instances Read instances with their filing.
 * @returns {object} A companyfacts object with the added facts.
 */
function withInstances(companyfacts, instances) {
  const gaap = { ...(companyfacts?.facts?.['us-gaap'] || {}) }, held = heldReports(companyfacts), key = (f) => f.accn + '|' + (f.start || '') + '|' + f.end;
  for (const { accn, filed, reportDate, concepts } of instances) {
    if (filed && held({ accn, filed, reportDate })) continue;
    for (const [concept, units] of Object.entries(concepts)) for (const [unit, rows] of Object.entries(units)) {
      const node = gaap[concept] || {}, there = new Set((node.units?.[unit] || []).filter((f) => f.accn === accn).map(key));
      gaap[concept] = { ...node, units: { ...(node.units || {}), [unit]: [...(node.units?.[unit] || []), ...rows.filter((f) => !there.has(key(f)))] } };
    }
  }
  return { ...companyfacts, facts: { ...(companyfacts?.facts || {}), 'us-gaap': gaap } };
}

module.exports = { readInstance, withInstances, heldReports, readFrame };
