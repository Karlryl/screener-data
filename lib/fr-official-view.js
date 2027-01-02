'use strict';
/**
 * lib/fr-official-view.js: official annual figures of French listings from the report packages in DILA's open data (W17, France, prototype, shadow). Pure, no network.
 *
 * Input is one filing: its metadata file and its package, both as published. Every figure is one tagged number of the consolidated statements in that one report, the year
 * before from the same report. Nothing is converted, added up or guessed; what is missing says why. Rules, coverage and limits: docs/w17/frankreich-dila.md.
 */
const { scan } = require('./xml-scan.js');
const { openPackage, pageOf } = require('./esef-package.js');
const { readReport, yearsOf, figureOf, anchorsOf } = require('./ixbrl-facts.js');
/** Name and version of the format shared by all countries. */
const SCHEMA = 'country-official-view/v1';
const HOST = 'echanges.dila.gouv.fr', FOLDER = 'https://' + HOST + '/OPENDATA/AMF/';
const LICENCE = { name: 'Licence Ouverte / Open Licence 2.0', url: 'https://github.com/etalab/licence-ouverte/blob/master/LO.md' };
/** The four figures and the one standard element each is read from. */
const ELEMENTS = { revenue: 'Revenue', grossProfit: 'GrossProfit', operatingIncome: 'ProfitLossFromOperatingActivities', netIncome: 'ProfitLossAttributableToOwnersOfParent' };
/** Many French companies tag their sales as revenue from contracts with customers (IFRS 15) and tag no total. Taken only when no other kind of revenue stands beside it. */
const CONTRACTS = 'RevenueFromContractsWithCustomers', BESIDE = /^(OtherRevenue|InsuranceRevenue|RentalIncome.*|RevenueFrom(?!ContractsWithCustomers$).+)$/;
/** AMF's code for an annual financial report. A registration document carries it as its second code. */
const ANNUAL = '003000';
/** Elements that tell the financial year. */
const YEAR = [...Object.values(ELEMENTS), CONTRACTS, 'ProfitLoss'];
const FILE = /^[A-Za-z0-9]{3}\/\d{4}\/\d\d\/FC[A-Za-z0-9]{3}\d+_\d{8}\.[a-z]{2,5}$/, PACKAGE = /\.(zip|xbri)$/;
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0), empty = (reason) => ({ value: null, reason }), codeOf = (e) => e.code || 'report-unreadable';

/** Is this a legal entity identifier with a right check number (ISO 17442)? Filers type it by hand, and some mistype it. @param {string} s Text. @returns {boolean} Yes or no. */
const isLei = (s) => /^[A-Z0-9]{18}\d\d$/.test(s || '') && BigInt(s.replace(/[A-Z]/g, (c) => c.charCodeAt(0) - 55)) % 97n === 1n;

/**
 * Reads the metadata file of one filing. @param {string} xml Its text.
 * @returns {{name: string, isin: string|null, lei: string|null, ticker: string|null, types: string[], title: string, language: string, sent: string, status: string, replaces: string|null, file: string}} Placeholders of nines become null.
 */
function readMetadata(xml) {
  const seen = {}, types = [];
  let inType = false;
  scan(xml, {
    open({ local, attrs }) {
      inType = local === 'INF_STP_INF';
      if (seen[local] && !inType && local !== 'INF_LST_DIF') throw Object.assign(new Error('[fr] twice: ' + local), { code: 'metadata-unreadable' });
      seen[local] = attrs;
    },
    close() { inType = false; },
    text(run) { if (inType) types.push(run.trim()); },
  });
  const firm = seen.identificationSociete, tick = seen.ISO_CODE_TKR, info = seen.InformationDeposee, status = seen.INF_UPG_INF, file = seen.FichierDeContenu?.INF_FIC_NOM;
  if (!firm || !info || !FILE.test(file || '')) throw Object.assign(new Error('[fr] metadata'), { code: 'metadata-unreadable' });
  const real = (v, form) => (v && !/^9+$/.test(v) && form.test(v) ? v : null);
  return { name: firm.ISO_NOM_SOC, isin: real(firm.ISO_CD_ISI, /^[A-Z]{2}[A-Z0-9]{9}\d$/), lei: isLei(firm.ISO_CD_LEI) ? firm.ISO_CD_LEI : null, ticker: real(tick?.ISO_CD_TKR, /^[A-Z0-9]{1,8}$/),
    types: [...new Set([info.INF_STP_PRI, ...types])], title: info.INF_TIT_INF, language: info.INF_LNG_INF, sent: info.INF_DAT_EMT, status: status?.INF_UPG_STS ?? '', replaces: status?.INF_UPG_REL || null, file };
}

/** The attribution line DILA asks for, for one file. @param {string} file Path below the AMF folder. @param {string} date Day of the file. @returns {string} Producer, long address, file name and file date. */
const attributionOf = (file, date) => 'Source: Info-financiere.gouv.fr/DILA, ' + FOLDER + file + ', ' + file.split('/').pop() + ', ' + date;

/**
 * The element a report's revenue is read from, one for both years. @param {object[]} facts Facts of the report. @param {{start: string, end: string}} span Its year.
 * @returns {string} The total when it is tagged in that year, else the revenue from contracts with customers when that is, else the total.
 */
const revenueElement = (facts, span) => [ELEMENTS.revenue, CONTRACTS].find((e) => facts.some((f) => f.element === e && f.start === span.start && f.end === span.end)) || ELEMENTS.revenue;

/** Length of a period. */
const days = (s) => Math.round((Date.parse(s.end) - Date.parse(s.start)) / 864e5) + 1;

/** Why a standard element is missing: the company may have used one of its own instead. */
function whyMissing(element, facts, anchors, span) {
  const id = 'ifrs-full_' + element, own = (x) => facts.some((f) => f.company && f.company.replace(':', '_') === x && f.start === span.start && f.end === span.end);
  const hit = anchors.find((a) => (a.wider === id && own(a.narrower)) || (a.narrower === id && own(a.wider)));
  return hit ? { ...empty('only-a-company-element'), companyElement: hit.wider === id ? hit.narrower : hit.wider, anchoredAs: hit.wider === id ? 'part-of-' + element : 'wider-than-' + element } : empty('element-not-tagged');
}

/**
 * Growth in percent with one decimal. @param {object} now Revenue cell. @param {object} before Revenue cell of the year before.
 * @returns {object} Cell; empty when the rounding of the two printed amounts can move it by a point or more.
 */
function growthOf(now, before) {
  const g = (a, b) => (a / b - 1) * 100, u = now.uncertainty, v = before.uncertainty;
  if (u === undefined || v === undefined) return empty('precision-not-stated');
  if (before.value - v <= 0 || g(now.value + u, before.value - v) - g(now.value - u, before.value + v) >= 1) return empty('rounding-uncertainty-too-large');
  return { value: Math.round(g(now.value, before.value) * 10) / 10, unit: 'percent' };
}

/**
 * One listing from one filing. @param {{ticker: string, name: string}} listing The board's ticker (with .PA) and name.
 * @param {{metadata: object|null, issuer?: object, file?: string, bytes: Buffer, fileDate: string}} filing The package as filed, the day the source gives for the file, and who filed it: `metadata`
 *   (readMetadata) of this very filing; or, when that is not at hand, `issuer`, the metadata of any other filing of the company, with `file`, the path of the package. Then the LEI must join the two.
 * @returns {{row: object}|{reason: string, detail?: string}} The row, or why the listing has none.
 */
function listingOf({ ticker, name }, { metadata, issuer, file = metadata?.file, bytes, fileDate }) {
  const m = metadata || issuer;
  if (!FILE.test(file || '')) return { reason: 'metadata-unreadable', detail: 'file name' };
  if (m.ticker !== ticker.replace(/\.PA$/, '') || !ticker.endsWith('.PA')) return { reason: 'filing-names-another-ticker', detail: m.ticker ?? 'none' };
  if (metadata && !m.types.includes(ANNUAL)) return { reason: 'not-an-annual-report', detail: m.types.join(' ') };
  if (!metadata && !m.lei) return { reason: 'filing-not-joined-by-an-identifier' };
  if (!PACKAGE.test(file) && !file.endsWith('.xhtml')) return { reason: 'no-machine-readable-report', detail: file.split('.').pop() };
  let pack, report, anchors;
  try { pack = PACKAGE.test(file) ? openPackage(bytes) : pageOf(bytes); report = readReport(pack.report); anchors = anchorsOf(pack.definitions); } catch (e) { if (!e.code) throw e; return { reason: codeOf(e), detail: e.message }; }
  if (report.leis.length !== 1) return { reason: 'report-names-several-companies', detail: report.leis.join(' ') };
  if (m.lei && m.lei !== report.leis[0]) return { reason: 'report-of-another-company', detail: report.leis[0] };
  const { facts } = report, year = yearsOf(facts, YEAR);
  if (!year) return { reason: 'no-financial-year-tagged' };
  const url = FOLDER + file, span = { start: year.start, end: year.end }, sales = revenueElement(facts, span);
  const cell = (key, p) => {
    const element = key === 'revenue' ? sales : ELEMENTS[key], r = figureOf(facts, element, p), f = r.fact;
    if (r.value === null) return r.reason === 'element-not-tagged' ? whyMissing(element, facts, anchors, p) : r;
    if (element === CONTRACTS && facts.some((x) => BESIDE.test(x.element || '') && x.start === p.start && x.end === p.end && x.value !== 0)) return empty('further-revenue-beside-the-total');
    if (r.value === 0) return empty('filed-as-zero');
    if (key === 'revenue' && r.value < 0) return empty('negative-revenue');
    return { value: r.value, unit: r.unit, derivation: 'reported-12M', element: 'ifrs-full:' + element, ...(f.label ? { label: f.label } : {}), form: 'annual report (ESEF)', filed: fileDate, url,
      ...(/^-?\d+$/.test(f.decimals || '') ? { uncertainty: 0.5 * 10 ** -Number(f.decimals) } : {}) };
  };
  const now = Object.fromEntries(Object.keys(ELEMENTS).map((k) => [k, cell(k, span)])), before = Object.fromEntries(Object.keys(ELEMENTS).map((k) => [k, cell(k, year.before)]));
  if (now.revenue.value === null) return { reason: 'no-revenue-in-the-newest-year', detail: now.revenue.reason };
  if (before.revenue.value === null) return { reason: 'no-revenue-a-year-before', detail: before.revenue.reason };
  const units = new Set([...Object.values(now), ...Object.values(before)].filter((c) => c.value !== null).map((c) => c.unit));
  if (units.size !== 1) return { reason: 'several-currencies', detail: [...units].join(' ') };
  const { revenue: revenueYearBefore, ...yearBefore } = before;
  return { row: { ticker, name, nameLocal: m.name, code: m.isin, lei: report.leis[0], exchange: 'Euronext Paris', currency: [...units][0], sourceDate: fileDate, start: year.start, end: year.end,
    startYearBefore: year.before.start, endYearBefore: year.before.end, revenue: now.revenue, revenueYearBefore,
    revenueGrowth: Math.abs(days(year) - days(year.before)) > 7 ? empty('years-of-different-length') : growthOf(now.revenue, revenueYearBefore),
    netIncome: now.netIncome, operatingIncome: now.operatingIncome, grossProfit: now.grossProfit, yearBefore, joinedBy: metadata ? 'metadata-of-the-filing' : 'lei-in-another-filing', attribution: attributionOf(file, fileDate) } };
}

/**
 * The list of one country. @param {{listings: Array<{ticker: string, name: string, filing: object|null, why?: string}>, asOf: string, generatedAt: string}} input Listings, each with its newest annual filing or the reason it has none.
 * @returns {object} The file: header, rows, and the listings without a row.
 */
function buildView({ listings, asOf, generatedAt }) {
  const rows = [], without = [];
  for (const l of listings) {
    const r = l.filing ? listingOf(l, l.filing) : { reason: l.why || 'no-annual-report-in-the-open-data' };
    if (r.row) rows.push(r.row); else without.push({ ticker: l.ticker, ...r });
  }
  rows.sort((a, b) => order(a.ticker, b.ticker)); without.sort((a, b) => order(a.ticker, b.ticker));
  return { schema: SCHEMA, country: 'fr', asOf, generatedAt, currency: [...new Set(rows.map((r) => r.currency))].join(' '),
    attribution: 'Source: Info-financiere.gouv.fr/DILA, ' + FOLDER + ' (file name and file date stand beside each company)', licence: LICENCE, allowedHosts: [HOST],
    counts: { listings: listings.length, rows: rows.length, without: without.length }, rows, without };
}

/**
 * Checks a list before it is written or read. @param {object} view Result of buildView. @returns {string[]} Errors, empty when the file may be used.
 */
function viewErrors(view) {
  if (view?.schema !== SCHEMA || view.country !== 'fr' || !Array.isArray(view.rows) || !Array.isArray(view.without)) return ['schema'];
  const out = [], seen = new Set(), say = (r, what) => out.push(r.ticker + ': ' + what), eve = (d) => new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10);
  for (const r of [...view.rows, ...view.without]) { if (seen.has(r.ticker)) say(r, 'twice'); seen.add(r.ticker); }
  for (const w of view.without) if (!w.reason) say(w, 'no reason');
  for (const r of view.rows) {
    if (r.endYearBefore !== eve(r.start)) say(r, 'the two years do not adjoin');
    if (r.end >= r.sourceDate || r.sourceDate > view.asOf) say(r, 'dates');
    if (!r.attribution?.includes(FOLDER)) say(r, 'attribution');
    const cells = { revenue: r.revenue, revenueYearBefore: r.revenueYearBefore, netIncome: r.netIncome, operatingIncome: r.operatingIncome, grossProfit: r.grossProfit, ...Object.fromEntries(Object.entries(r.yearBefore || {}).map(([k, c]) => [k + ' a year before', c])) };
    for (const [k, c] of Object.entries(cells)) {
      if (c?.value === null ? !c.reason || k.startsWith('revenue') : !Number.isSafeInteger(c?.value) || c.value === 0 || c.unit !== r.currency || !c.url?.startsWith(FOLDER)) say(r, k);
    }
  }
  if (view.counts?.listings !== view.rows.length + view.without.length) out.push('counts');
  return out;
}

module.exports = { isLei, revenueElement, YEAR, buildView, viewErrors, growthOf, listingOf, readMetadata, attributionOf, SCHEMA, ELEMENTS, FOLDER };
