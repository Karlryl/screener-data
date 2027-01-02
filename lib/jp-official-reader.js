'use strict';
/**
 * lib/jp-official-reader.js: figures of one EDINET filing and the list made of them. Pure, no network. W17 Japan, shadow: nothing on a board reads this.
 *
 * Input is the CSV form of a filing (API type 5). The rules proven for the Japanese yearly series are imported from scripts/build-jpannual.js, not copied: which context is the group
 * and which the single company, the check of that rule on the filing itself, "two different figures for one row stop", and the row names of JGAAP and IFRS.
 *
 * A figure exists only when a row of THIS filing carries it, in yen, for the whole group, in the current period; the year before comes from the same filing. Everything else is empty
 * with a reason. The rows carry no dates (only "current" and "one before"), so the days come from the filing's own cover data (jpdei_cor), which the choice in the list must match.
 *
 * Half-year reports name their contexts "Interim" and "Prior1Interim"; "Prior1Year" in them is the last FULL year (instance guide 5-4-4, official samples 4 to 6). Their contexts are
 * renamed to the yearly names and the full years dropped, then the same imported rules run.
 *
 * PROOF: only what was seen on real filings may reach the list. Real are yearly reports with the row names of build-jpannual.js (ten under JGAAP, one under IFRS); the three of
 * them kept as fixtures are general industry (CTE), so every other form waits, as does an entry changed by the agency and a filing with a second sales row in the summary. Half-year reports, corrections, US GAAP and the
 * further revenue rows are known from the specification, the taxonomy and samples; their figures carry proof "to-be-proven-on-the-first-real-run" and stay out of the list.
 */
const { parseTsv, pruefeKonsolidierung, kontextTeile, werteJeVersatz, FELDER, SP } = require('../scripts/build-jpannual.js');

const SCHEMA = 'country-official-view/v1', UNIT = 'JPY', UNIT_COLUMN = 6, LABEL_COLUMN = 1;
const REAL = 'real-filings', OPEN = 'to-be-proven-on-the-first-real-run';
const HEADER = ['要素ID', '項目名', 'コンテキストID', '相対年度', '連結・個別', '期間・時点', 'ユニットID', '単位', '値'];
/** Kinds of report whose CSV form was read on real filings. Add 'half-year' only after the sample check in docs/w17/japan-edinet.md. */
const PROVEN_KINDS = new Set(['annual']);
const STANDARDS = { 'Japan GAAP': 'JGAAP', IFRS: 'IFRS', 'US GAAP': 'US GAAP' };
const DERIVATION = { annual: 'printed-year', 'half-year': 'printed-half-year' };
const S = 'jpcrp_cor:', B = 'SummaryOfBusinessResults';
const real = (standard, field) => FELDER[standard][field].el.map((name) => ({ name, proof: REAL }));
const open = (...names) => names.map((name) => ({ name: S + name + B, proof: OPEN }));
/** Rows per figure. `check`: the same figure in the statement itself, which must agree where it is printed. */
const ROWS = {
  JGAAP: {
    revenue: { rows: [...real('JGAAP', 'annualRev'), ...open('OperatingRevenue1', 'OperatingRevenue2', 'GrossOperatingRevenue')], check: 'jppfs_cor:NetSales' },
    operatingIncome: { rows: real('JGAAP', 'annualOpInc') },
    netIncome: { rows: real('JGAAP', 'annualNetIncome'), check: 'jppfs_cor:ProfitLossAttributableToOwnersOfParent' },
    grossProfit: { rows: real('JGAAP', 'annualGrossProfit') },
  },
  IFRS: {
    revenue: { rows: real('IFRS', 'annualRev'), check: 'jpigp_cor:RevenueIFRS' },
    operatingIncome: { rows: real('IFRS', 'annualOpInc') },
    netIncome: { rows: real('IFRS', 'annualNetIncome'), check: 'jpigp_cor:ProfitLossAttributableToOwnersOfParentIFRS' },
    grossProfit: { rows: real('IFRS', 'annualGrossProfit') },
  },
  // Taxonomy 2026. The US GAAP statements themselves are text without rows, so a gross profit cannot exist.
  'US GAAP': {
    revenue: { rows: open('RevenuesUSGAAP') },
    operatingIncome: { rows: open('OperatingIncomeLossUSGAAP') },
    netIncome: { rows: open('NetIncomeLossAttributableToOwnersOfParentUSGAAP') },
    grossProfit: { rows: [] },
  },
};
const FIGURES = Object.keys(ROWS.JGAAP);
const DAY = 86400000, ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Days after the end of its period for which a report counts as the newest; derivation in docs/w17/japan-edinet.md. The 200 days of the quarterly countries fit neither kind. */
const MOST_DAYS_OLD = { annual: 240, 'half-year': 285 };
/** The one industry form seen on real filings: general commerce and industry. */
const PROVEN_INDUSTRY = 'CTE';
/** A sales row in the summary, whatever its prefix. */
const SALES_ROW = /^[^:]+:\w*(?:Revenue|NetSales)\w*SummaryOfBusinessResults$/;

/** Stops the reading of a filing; `code` is the reason. */
class Stop extends Error { constructor(code, detail) { super(code + (detail ? ': ' + detail : '')); this.code = code; this.detail = detail; } }
const empty = (reason, detail) => ({ value: null, reason, ...(detail ? { detail } : {}) });
const count = (rows, test) => rows.filter(test).length;

/** One cover field. @param {string[][]} rows Rows. @param {string} name Name without prefix. @returns {string|null} Null for a missing one or a dash. @throws {Stop} When it is given twice with two values. */
function cover(rows, name) {
  const v = [...new Set(rows.filter((z) => z[SP.element] === 'jpdei_cor:' + name).map((z) => z[SP.wert].trim()))];
  if (v.length > 1) throw new Stop('cover-data-contradicts-itself', name);
  return !v.length || v[0] === '' || v[0] === '－' ? null : v[0];
}

/** How far a printed amount can be off: Japanese statements cut to thousands or millions, and the CSV does not say which. @param {number} v Amount. @returns {number} */
const stepOf = (v) => (v % 1000000 === 0 ? 1000000 : v % 1000 === 0 ? 1000 : 1);

/** Whether a day lies exactly one year before another; the end of February counts as one day. @param {string} before ISO day. @param {string} now ISO day. @returns {boolean} */
function yearApart(before, now) {
  const moved = new Date(now + 'T00:00:00Z');
  moved.setUTCFullYear(moved.getUTCFullYear() - 1);
  return Math.abs(moved.getTime() - Date.parse(before + 'T00:00:00Z')) <= DAY;
}

/** The rows the imported rules shall see. Half-year: "Interim" becomes "CurrentYear", "Prior1Interim" becomes "Prior1Year", full years go. @param {string[][]} rows Rows. @param {string} kind annual or half-year. @returns {string[][]} */
function periodRows(rows, kind) {
  if (kind === 'annual') return rows;
  return rows.filter((z) => !kontextTeile(z[SP.kontext])).map((z) => {
    const m = /^(?:Prior([1-9]))?Interim((?:Duration|Instant).*)$/.exec(z[SP.kontext] || '');
    if (!m) return z;
    const c = z.slice();
    c[SP.kontext] = (m[1] ? 'Prior' + m[1] + 'Year' : 'CurrentYear') + m[2];
    return c;
  });
}

/**
 * Proof that a context without suffix is the group in this filing. @param {string[][]} rows From periodRows. @param {string} kind annual or half-year. @param {string} docID For messages.
 * @returns {object} How often column 5 says group or single company for either kind of context. @throws {Stop} On one contradiction, or (yearly) too few rows to tell.
 */
function groupProof(rows, kind, docID) {
  const with_ = (member, mark) => count(rows, (z) => { const t = kontextTeile(z[SP.kontext]); return t && (member ? /^_NonConsolidatedMember(_|$)/.test(t.member) : t.member === '') && z[SP.kreis] === mark; });
  const seen = { plainGroup: with_(false, '連結'), plainSingle: with_(false, '個別'), memberGroup: with_(true, '連結'), memberSingle: with_(true, '個別') };
  if (seen.plainSingle || seen.memberGroup) throw new Stop('group-and-single-company-not-separable', JSON.stringify(seen));
  // The imported check wants 20 rows of the single company. A half-year report need not print the single company at all, so there the counts travel with the unproven figures.
  if (kind === 'annual') { try { pruefeKonsolidierung(docID, rows); } catch (e) { throw new Stop('group-not-proven', JSON.stringify(seen)); } }
  return seen;
}

/** One row of the group in one period (0 now, 1 the year before). @returns {{value: number, label: string}|{reason: string}|null} Null when the filing has no such row. */
function rowOf(rows, element, back, docID) {
  const own = rows.filter((z) => { const t = z[SP.element] === element && kontextTeile(z[SP.kontext]); return t && t.member === '' && t.versatz === back && t.art === 'Duration'; });
  if (!own.length) return null;
  let value;
  try { value = werteJeVersatz(own, element, 'KONZERN', docID).get(back); } catch (_) { return { reason: 'two-figures-for-one-row' }; }
  if (value === undefined) return { reason: 'row-without-a-number' };
  if (own.some((z) => z[UNIT_COLUMN] !== UNIT)) return { reason: 'unit-is-not-yen' };
  return { value, label: own[0][LABEL_COLUMN] };
}

/** One figure in one period. @returns {object} Cell with evidence or an empty one with the reason. */
function figure(rows, { rows: wanted, check }, back, about) {
  // The row of the statement stands in only where the summary has none of ours; that order was not seen on a real filing yet.
  const all = (list) => list.map((w) => ({ ...w, ...rowOf(rows, w.name, back, about.docID) })).filter((h) => h.reason || h.value !== undefined);
  const inSummary = all(wanted), found = inSummary.length || !check ? inSummary : all([{ name: check, proof: OPEN }]);
  const printed = found.filter((h) => h.reason !== 'row-without-a-number'), hits = printed.length ? printed : found.slice(0, 1); // a dash beside a printed row says nothing
  if (!hits.length) return empty('not-on-statement');
  if (hits.length > 1) return empty('several-rows-of-this-kind', hits.map((h) => h.name).join(', '));
  const [hit] = hits;
  if (hit.reason) return empty(hit.reason, hit.name);
  const twin = check && check !== hit.name && rowOf(rows, check, back, about.docID);
  if (twin?.reason && twin.reason !== 'row-without-a-number') return empty(twin.reason, check);
  if (Number.isFinite(twin?.value) && Math.abs(twin.value - hit.value) >= Math.max(stepOf(twin.value), stepOf(hit.value))) return empty('summary-and-statement-differ', check);
  return { value: hit.value, unit: UNIT, label: hit.label, element: hit.name, period: back ? 'year-before' : 'current', derivation: DERIVATION[about.kind], docID: about.docID, uncertainty: stepOf(hit.value),
    proof: about.seen ? hit.proof : OPEN };
}

/** Growth in percent, one decimal. @param {object} now Cell. @param {object} before Cell. @returns {object} Cell; empty where the rounding of the two could move it by a point. */
function growthOf(now, before) {
  if (now.value === null || before.value === null) return empty(before.reason || now.reason);
  const rate = (a, b) => 100 * (a / b - 1), off = Math.max(now.uncertainty, before.uncertainty);
  if (before.value <= off || rate(now.value + off, before.value - off) - rate(now.value, before.value) >= 1) return empty('rounding-uncertainty-too-large');
  return { value: Math.round(rate(now.value, before.value) * 10) / 10, unit: 'percent' };
}

/**
 * Reads one filing. @param {string} text The report's CSV, decoded. @param {{ticker: string, edinetCode: string, secCode: string}} firm Joined firm.
 * @param {{kind: string, docID: string, start: string, end: string, submitted: string, corrects: (string|null)}} filing From chooseFilings.
 * @returns {object} {ok: true, days, standard, figures now and the year before} or {ok: false, reason, detail}.
 */
function readFiling(text, firm, filing) {
  const { kind, docID } = filing, head = { ticker: firm.ticker, kind, docID, corrects: filing.corrects || null, submitted: filing.submitted };
  try {
    const [first = [], ...all] = parseTsv(text).filter((z) => z.length > 1 || z[0] !== '');
    if (HEADER.some((h, i) => first[i] !== h)) throw new Stop('csv-layout-not-read', 'header');
    const odd = all.findIndex((z) => z.length !== HEADER.length); // the older reader drops such rows without a word
    if (odd >= 0) throw new Stop('csv-layout-not-read', 'row ' + (odd + 2) + ' has ' + all[odd].length + ' columns');
    const at = (name) => cover(all, name);
    if (at('EDINETCodeDEI') !== firm.edinetCode || at('SecurityCodeDEI') !== firm.secCode) throw new Stop('filing-names-another-firm', at('EDINETCodeDEI') + ' ' + at('SecurityCodeDEI'));
    const amended = at('AmendmentFlagDEI'), of = at('IdentificationOfDocumentSubjectToAmendmentDEI');
    if (amended !== String(!!filing.corrects) || (filing.corrects && of !== filing.corrects)) throw new Stop('correction-names-another-report', amended + ' ' + of);
    const period = at('TypeOfCurrentPeriodDEI');
    if (period !== (kind === 'annual' ? 'FY' : 'HY')) throw new Stop('period-is-of-another-kind', period);
    const days = { start: at('CurrentFiscalYearStartDateDEI'), end: at('CurrentPeriodEndDateDEI'), startYearBefore: at('PreviousFiscalYearStartDateDEI'), endYearBefore: at('ComparativePeriodEndDateDEI') };
    if (!ISO.test(days.start || '') || !ISO.test(days.end || '') || days.end <= days.start) throw new Stop('days-not-in-the-cover-data', days.start + ' ' + days.end);
    const yearEnd = at('CurrentFiscalYearEndDateDEI');
    if (days.start !== filing.start || yearEnd !== filing.end || (kind === 'annual') !== (days.end === yearEnd)) throw new Stop('list-and-filing-give-other-days', days.start + ' ' + days.end + ' ' + yearEnd);
    const said = at('AccountingStandardsDEI'), standard = Object.hasOwn(STANDARDS, said) ? STANDARDS[said] : null;
    if (!standard) throw new Stop('accounting-standard-not-read', String(said));
    if (String(at('WhetherConsolidatedFinancialStatementsArePreparedDEI')).toLowerCase() !== 'true') throw new Stop('single-company-figures-only');
    const rows = periodRows(all, kind), group = groupProof(rows, kind, docID);
    const industry = at('IndustryCodeWhenConsolidatedFinancialStatementsArePreparedInAccordanceWithIndustrySpecificRegulationsDEI');
    const otherSales = rows.some((z) => { const c = SALES_ROW.test(z[SP.element]) && !ROWS[standard].revenue.rows.some((w) => w.name === z[SP.element]) && kontextTeile(z[SP.kontext]); return c && c.member === '' && c.art === 'Duration' && c.versatz <= 1; });
    // One condition not met and every figure of the filing waits. Two sales rows: which of them is the revenue was never checked.
    const about = { kind, docID, seen: PROVEN_KINDS.has(kind) && !filing.corrects && !filing.changedByAgency && industry === PROVEN_INDUSTRY && !otherSales };
    const comparable = ISO.test(days.startYearBefore || '') && ISO.test(days.endYearBefore || '') && yearApart(days.startYearBefore, days.start) && yearApart(days.endYearBefore, days.end);
    const now = {}, before = {};
    for (const f of FIGURES) {
      now[f] = figure(rows, ROWS[standard][f], 0, about);
      before[f] = !comparable ? empty('year-before-of-another-length') : figure(rows, ROWS[standard][f], 1, about);
      if (now[f].value !== null && before[f].value !== null && now[f].element !== before[f].element) before[f] = empty('year-before-in-another-row', before[f].element);
    }
    if (now.revenue.reason === 'not-on-statement' && industry && industry !== PROVEN_INDUSTRY) now.revenue = empty('industry-form-not-read', industry);
    return { ok: true, ...head, ...days, standard, consolidation: 'consolidated', industry, currency: UNIT, group, now, yearBefore: before };
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    return { ok: false, ...head, reason: e.code, ...(e.detail ? { detail: e.detail } : {}) };
  }
}

/**
 * One firm of the list. @param {object} reading Newest reading of the firm. @param {string} asOf Day of the list.
 * @returns {{row: object}|{reason: string, detail?: string}} Its row, or why it has none.
 */
function rowFor(reading, asOf) {
  if (!reading.ok) return { reason: reading.reason, ...(reading.detail ? { detail: reading.detail } : {}) };
  if ((Date.parse(asOf) - Date.parse(reading.end)) / DAY > MOST_DAYS_OLD[reading.kind]) return { reason: reading.kind === 'annual' ? 'half-year-report-expected' : 'report-too-old', detail: reading.end };
  const sourceDate = reading.submitted.slice(0, 10);
  // Only proven figures; each with the source and its day, as the common format wants.
  const shown = (cell) => (cell.value === null ? cell : cell.proof === REAL ? { ...cell, url: SITE, sourceDate } : empty(OPEN));
  const now = Object.fromEntries(FIGURES.map((f) => [f, shown(reading.now[f])])), before = Object.fromEntries(FIGURES.map((f) => [f + 'YearBefore', shown(reading.yearBefore[f])]));
  if (now.revenue.value === null) return now.revenue.reason === OPEN || now.revenue.reason === 'industry-form-not-read' ? { reason: now.revenue.reason, detail: reading.kind + ' ' + reading.standard + (reading.corrects ? ' correction' : '') } : { reason: 'no-revenue-in-the-newest-period', detail: now.revenue.reason };
  if (before.revenueYearBefore.value === null) return { reason: 'no-revenue-a-year-before', detail: before.revenueYearBefore.reason };
  return { row: { currency: reading.currency, periodKind: reading.kind, accountingStandard: reading.standard, statement: reading.consolidation, docID: reading.docID, corrects: reading.corrects, sourceDate,
    start: reading.start, end: reading.end, startYearBefore: reading.startYearBefore, endYearBefore: reading.endYearBefore, ...now, ...before, revenueGrowth: growthOf(now.revenue, before.revenueYearBefore) } };
}

/** Site named as the source. The API address is no link: it would carry the key. No public address of a single filing is documented; the docID finds it in the site's search. */
const SITE = 'https://disclosure2.edinet-fsa.go.jp/';
const LICENCE = { name: '公共データ利用規約（第1.0版）PDL1.0', url: 'https://www.digital.go.jp/resources/open_data/public_data_license_v1.0' };
/** The source line in the wording the site's terms give, and beside it the note on the editing and who did it (terms I 1.1). */
const ATTRIBUTION = `出典：EDINET閲覧（提出）サイト（${SITE}）、PDL1.0（${LICENCE.url}）。EDINET閲覧（提出）サイト（${SITE}）をもとにscreener-data作成（数値の抽出、前年同期比の計算）。`;

/**
 * The draft list. @param {{firms: object[], unjoined: object[], choices: Object<string, object>, readings: Object<string, object>, asOf: string, generatedAt: string}} o Joined firms, board tickers
 *   without a code, choice and newest reading by ticker.
 * @returns {object} Object in the common format of the countries, marked as a shadow; rows and without by ticker.
 */
function buildJapanView({ firms, unjoined, choices, readings, asOf, generatedAt }) {
  const rows = [], without = [...unjoined];
  for (const f of firms) {
    const names = { ticker: f.ticker, name: f.name || f.nameLocal }, c = choices[f.ticker];
    const r = c?.reason ? { reason: c.reason, ...(c.detail ? { detail: c.detail } : {}) } : readings[f.ticker] ? rowFor(readings[f.ticker], asOf) : { reason: 'not-read-in-this-run' };
    if (r.row) rows.push({ ...names, nameLocal: f.nameLocal, code: f.secCode.slice(0, 4), exchange: 'TSE', ...r.row }); else without.push({ ...names, ...r });
  }
  const order = (a, b) => (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0), reasons = {};
  rows.sort(order); without.sort(order);
  for (const { reason } of without) reasons[reason] = (reasons[reason] || 0) + 1;
  return { schema: SCHEMA, shadow: true, country: 'jp', asOf, generatedAt, currency: UNIT, attribution: ATTRIBUTION, licence: LICENCE, allowedHosts: [new URL(SITE).host], sourceUrl: SITE,
    counts: { listings: rows.length + without.length, rows: rows.length, withGrowth: count(rows, (r) => r.revenueGrowth.value !== null), without: reasons }, rows, without };
}

module.exports = { readFiling, buildJapanView, rowFor, growthOf, periodRows, yearApart, stepOf, ROWS, FIGURES, OPEN, REAL, MOST_DAYS_OLD, ATTRIBUTION };
