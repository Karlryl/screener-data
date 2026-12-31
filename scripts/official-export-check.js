#!/usr/bin/env node
'use strict';
/**
 * scripts/official-export-check.js: the barrier in front of the publication of a run that shows official company figures only.
 *
 * lib/official-only.js keeps vendor figures out at the entrance. This check stands at the exit and trusts none of it: it reads the
 * finished export as published and the folder of official records (scripts/official-corpus.js), and refuses
 *   1. a file nobody has classed: a new writer could carry vendor figures into the tree;
 *   2. a row of a listing without an official record;
 *   3. a figure that differs from the record: market value, free cash flow margin, gross margin, P/E, EV/sales, dividend yield, P/S (calculated again), and the
 *      growth, calculated again from the two figures of the record at the ends the row names; three-year growth and the figures of
 *      bewertung.json (calculated again); payout ratio,
 *      return on equity and quarterly earnings per share have no official figure yet and must be empty;
 *      In a row of the filter also the ends of the periods: twelve months (zb), three years (g3b), dividends (dyb);
 *   4. a scored row without the mark scoreSource "official", by which findash tells it from a row of today, or a file with such rows
 *      without figuresSource "official" and the day of the figures;
 *      A number inside a row may stand only in a field of ROW_NUMBERS, so a new figure stops here until somebody has said where it comes from;
 *   5. a text or source that names the vendor outside prices, targets and estimates;
 *   6. a reason that calls a figure unproven beside a filled value of the same figure, also when the two stand in different files (INBX: growth 550 %).
 *      With --report (the daily run) such a figure is emptied and named in that file, so one row does not keep yesterday's figures of all firms on the page;
 *      a pattern stops the run all the same: more than MANY listings, or every listing of a file that shows this figure.
 * One folder is published beside the export with the sources of before (SIDE, for a running measurement in findash): --side names it. It may
 * hold its four files and nothing else, all of one run and none of them marked as official. tests/official-only.test.js holds every copy into the public tree.
 *
 * node scripts/official-export-check.js --corpus <folder> [--v1 outputs/findash-export/v1] [--scoring outputs/hypergrowth] [--side <folder>] [--report <file>]
 * Exit 0 clean, 1 refused, 2 usage.
 */
const fs = require('node:fs');
const path = require('node:path');
const { isMetadataSnapshot } = require('../lib/snapshot-fs.js');
const { isOfficialRecord, provenNewestQuarter, BASIS } = require('../lib/official-record.js');

const ROOT = path.join(__dirname, '..');
const BRANCH = 'consumer-discretionary|consumer-staples|energy|financials|health-care|industrials|it-services|materials|real-estate|semiconductors|software-comm-services|tech-hardware|utilities';
/** Files of the export and how they are read: `rows` in full, `names` only for vendor texts (no figure of a firm stands in them). */
const FILES = [
  [new RegExp(`^(?:full/|quality/|smallcap/)?(?:${BRANCH}|overview|index)\\.json$`), 'rows'],
  [/^(?:survival|excluded)\.json$/, 'rows'],
  [/^filter\/(?:universum|bewertung|preisschritt)\.json$/, 'rows'],
  [/^(?:rule40|vergleich)\/[a-z0-9-]+\.json$/, 'rows'],
  [/^waechter\/plausibilitaet\.json$/, 'rows'],
  [/^(?:(?:quality|smallcap|rule40)\/)?provenance\/[a-z0-9-]+\.json$/, 'rows'],
  // Price momentum and the 13F filings of one fund at the SEC; only its market aggregates weigh with the market values of other jobs.
  [/^druckenmiller\/(?:candidates|duquesne13f|meta|regime)\.json$/, 'names'],
  // Marks of a part that failed or passed; a reason text, no figure.
  [/(?:^|\/)_failed(?:\.json)?$/i, 'names'],
];
// Lists without a score that carry company figures all the same.
const MARKED = /^(?:excluded\.json$|vergleich\/)/;
// Rows that name a listing without a figure of it: listings that left the exchange, and yesterday's findings of the watcher.
const NAMES_ONLY = /^(?:excluded\.json\.listingExits|excluded\.json\.homeListing|waechter\/plausibilitaet\.json\.gestern)\b/;
// Why a listing left the exchange: the reasons are about what the price feed says of the listing, no figure of a company rests on them.
const LISTING_WORDS = /^excluded\.json\.listingExits\b/;
const VENDOR = /yahoo|anbieter|lieferant/i;
// Where the vendor is the right source: prices, and the listing key of the evidence file.
const VENDOR_ALLOWED = /(?:\.price12m\.source|\.ath(?:\.[a-z]+)*|\.listingId|\.provenanceRunId|\.(?:n|name|url|documentUrl))$|\.newerPeriod\.fields\.[A-Za-z]+$/i;

// Every number a row may carry (path from the row on). Those of a company are compared in differences(); the rest is made of them by the
// score, or is a price, a target or an estimate. A figure of the vendor that no official source has (payout ratio, EBITDA margin, value per
// share class, open items) is missing here on purpose.
const ROW_NUMBERS = new Set(`rank rk score sc scoreBase scoreCycleLegacy scoreShrunk cohortN coverageWeight axisBreakdown.pct axisBreakdown.weight
  factors.burn factors.cycle factors.cycleLegacy factors.growth cycleYears cycleDeductionAtLeast marketCap mc marketCapLowerBound.value tradingFxRateApplied
  revGrowthYoYPct revGrowthPctUsed g g3 g31Shadow.v1.pct revAccelerationBasis.quarterComparisons fcf fcfMarginPct gm r40 ps evs pe dy ep cp bp nd
  overview.value overview.companion overviewValue overviewCompanion g31OverviewShadow.value profitStreak.jahre profitStreak.letzterVerlust
  profitStreak.tiefe qPunkte qSpanTage runwayQuarters annualPairsShadow.windowDays fcfShadow.fcfMarginStmtFY fcfShadow.r40Shadow
  fcfShadow.ruleOfXHeute fcfShadow.ruleOfXShadow nativeValue normalizedValue unitMultiplier fx.rate
  ath ath.distancePct ath.monthsAgo d52 price12m.changePct price12m.fromClose price12m.toClose c0 c1 fpe
  werte.revGrowthYoYPct werte.tage werte.score werte.scoreShrunk werte.rank werte.marketCap werte.marketCapVorher werte.faktor werte.abstandPct
  werte.wert werte.handelstage platz hyperGrowthRang`.split(/\s+/).concat(['growth', 'grossProfit', 'acceleration'].flatMap((k) =>
  ['distanceDays', 'priorLengthDays', 'shadow', 'today'].map((f) => `annualPairsShadow.${k}.${f}`))));

/** The numbers inside a row that stand in no field of ROW_NUMBERS. A row within the row is a row of its own. @returns {string[]} Their paths. */
function unknownNumbers(node, at = '') {
  if (typeof node === 'number') {
    const own = at.replace(/^hinweise\.details\./, ''); // the comparison list repeats a field of the board row under its notes
    return [at, own, own === at ? at : 'annualPairsShadow.' + own].some((k) => ROW_NUMBERS.has(k)) ? [] : [at];
  }
  if (node === null || typeof node !== 'object') return [];
  if (Array.isArray(node)) return [...new Set(node.flatMap((x) => unknownNumbers(x, at)))];
  if (at && (typeof node.ticker === 'string' || typeof node.t === 'string')) return [];
  return Object.entries(node).flatMap(([k, v]) => unknownNumbers(v, at ? `${at}.${k}` : k));
}

const figure = (row) => { const v = row !== null && typeof row === 'object' ? row.value : row; return Number.isFinite(v) ? v : null; };
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

/** The revenue the growth is measured with at a period end; a producer of oil and gas has a series without its price hedges. */
function atEnd(record, basis, end) {
  const [box, field] = basis === 'year' ? ['annual', 'annualRev'] : ['timeseries', 'revenueQ'];
  const i = (record[box]?.[field + 'Ends'] || []).findIndex((e) => typeof e === 'string' && e.slice(0, 10) === end);
  return i < 0 ? null : figure((record.growthRevenue ?? record[box])[field][i]);
}

/**
 * Revenue a year before the newest quarter as the newest report prints it beside that quarter. The series leaves the older quarter empty where two
 * filings give it differently, and the boards then take this one, for the growth of the newest quarter alone.
 * @param {object} record Official record. @returns {{end: string, value: number}|null} null without such a figure, or where it stands beside another quarter.
 */
function printedBeside(record) {
  const own = record.growthComparison, newest = record.timeseries?.revenueQEnds?.[0]?.slice(0, 10);
  if (!own || own.basis !== BASIS || !newest || own.currentEnd?.slice(0, 10) !== newest || typeof own.end !== 'string') return null;
  const value = record.growthRevenue ? own.beforeHedging : own.value, days = (Date.parse(newest) - Date.parse(own.end)) / 86400000;
  return Number.isFinite(value) && value > 0 && days > 330 && days < 400 ? { end: own.end.slice(0, 10), value } : null;
}

/** Whether a ratio is the change of a series between two of its positions a year apart. */
function isChangeOf(values, ends, shown, tolerance) {
  const days = (ends || []).map((e) => Date.parse(e) / 86400000);
  return (values || []).some((now, i) => values.some((before, k) => days[i] - days[k] > 330 && days[i] - days[k] < 400 && now !== null && before !== null && before !== 0
    && near(shown, (now - before) / Math.abs(before), tolerance)));
}

/** The figures calculated from the record that boards show beside the score: growth of the gross profit or its stand-in, and the sum of growth and margin. */
function derivedDifferences(row, record) {
  const out = [], a = record.annual || {}, q = record.timeseries || {}, list = (v) => (v || []).map(figure);
  const kind = row.overviewKind ?? row.overview?.kind, value = row.overviewValue ?? row.overview?.value;
  const income = list(a.annualNetIncome), worn = list(a.annualDepreciation);
  const series = { gp: [[list(q.grossProfitQ), q.grossProfitQEnds], [list(a.annualGP), a.annualGPEnds]],
    'revenue-badge': [[list((record.growthRevenue ?? q).revenueQ), q.revenueQEnds], [list((record.growthRevenue ?? a).annualRev), a.annualRevEnds]],
    'ffo-badge': [[income.map((v, i) => (v === null || (worn[i] ?? null) === null ? null : v + worn[i])), a.annualNetIncomeEnds]] }[kind];
  if (Number.isFinite(value) && kind !== 'runway-badge' && !(series || []).some(([v, e]) => isChangeOf(v, e, value, 0.0006))) out.push(`${kind} ${value}, which no two figures of the record give`);
  const used = row.revGrowthPctUsed;
  if (Number.isFinite(used) && !(Math.abs(used) <= Math.abs(row.revGrowthYoYPct) + 0.06)) out.push(`growth used ${used} beside ${row.revGrowthYoYPct}`);
  if (Number.isFinite(row.r40) && Number.isFinite(used) && !near(row.r40, used + row.fcfMarginPct, 0.11)) out.push(`r40 ${row.r40}, from ${used} and ${row.fcfMarginPct}`);
  const year = row.fcfShadow?.fcfMarginStmtFY, own = figure(a.annualFCF?.[0]) / figure(a.annualRev?.[0]) * 100;
  if (Number.isFinite(year) && !near(year, own, 0.06)) out.push(`free cash flow margin of the year ${year}, from the record ${own}`);
  if (typeof row.fieldPath === 'string' && Number.isFinite(row.normalizedValue)) { // a record of the evidence file
    const [box, field, i] = row.fieldPath.split('.'), right = i === undefined ? null : figure((record[box] || {})[field]?.[i]);
    if (i !== undefined && right !== row.normalizedValue) out.push(`${row.fieldPath} ${row.normalizedValue}, in the record ${right}`);
  }
  return out;
}

/** Whether a growth without a named end is one between two positions of the record a year apart. The feed of the filter names no end. */
function isGrowthOf(record, shown) {
  const beside = printedBeside(record), newest = beside && atEnd(record, 'quarter', record.timeseries.revenueQEnds[0].slice(0, 10));
  if (beside && newest !== null && near(shown, (newest / beside.value - 1) * 100, 0.006)) return true;
  return [['timeseries', 'revenueQ'], ['annual', 'annualRev']].some(([box, field]) => {
    const values = (record.growthRevenue ?? record[box])?.[field] || [], days = (record[box]?.[field + 'Ends'] || []).map((e) => Date.parse(e) / 86400000);
    return values.some((now, i) => values.some((before, k) => days[i] - days[k] > 330 && days[i] - days[k] < 400 && figure(before) > 0 && figure(now) !== null
      && near(shown, (figure(now) / figure(before) - 1) * 100, 0.006)));
  });
}

// What the filter may say about a listing without an official record: who it is and where its price stands (namesOnly of lib/official-only.js).
const OTHERS = { 'filter/universum.json': ['t', 'n', 'c', 'rg', 's', 'd52', 'ath', 'asOf', 'aus', 'peSt', 'dySt'], 'filter/preisschritt.json': ['t', 'd0', 'c0', 'd1', 'c1'] };

/** The only published folder with company figures of the vendor, and the files it may hold. */
const SIDE = { name: 'bisherige-quellen', files: ['bewertung.json', 'index.json', 'preisschritt.json', 'universum.json'] };

/** Checks the one folder that keeps the sources of before. @param {string} dir The folder; it may be missing. @returns {string[]} What is refused. */
function sideErrors(dir) {
  if (path.basename(dir) !== SIDE.name) return [`${dir}: only a folder ${SIDE.name} may keep the sources of before`];
  if (!fs.existsSync(dir)) return [];
  const runs = new Set();
  const errors = fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (!e.isFile() || !SIDE.files.includes(e.name)) return [`${SIDE.name}/${e.name}: only ${SIDE.files.join(', ')} may keep the sources of before`];
    const content = JSON.parse(fs.readFileSync(path.join(dir, e.name), 'utf8'));
    runs.add(content.generated_at);
    return content.figuresSource === undefined && !(content.rows || []).some?.((r) => r.scoreSource !== undefined) ? [] : [`${SIDE.name}/${e.name}: marked as official`];
  });
  const missing = SIDE.files.filter((f) => !fs.existsSync(path.join(dir, f)));
  if (missing.length) errors.push(`${SIDE.name}: ${missing.join(', ')} missing`);
  if (runs.size > 1) errors.push(`${SIDE.name}: files of different runs`); // findash copies a day only when all four carry one generated_at
  return errors;
}

/** The figures of filter/bewertung.json, calculated again from the newest year of the record. @returns {string[]} What differs. */
function valuationDifferences(row, record, cap) {
  const a = record.annual || {}, sheet = a.annualBalance?.[0] || {}, cash = figure(a.annualOCF?.[0]), of = (v) => v / cap * 100;
  const want = { ep: of(figure(record.commonHolders?.profit) ?? NaN), cp: (cash ?? NaN) / (figure(record.equityValue) ?? NaN) * 100, bp: of(figure(record.commonHolders?.equity) ?? NaN), nd: ((figure(sheet.totalDebt) ?? NaN) - (figure(sheet.totalCash) ?? NaN)) / (cash ?? NaN) };
  const out = Object.entries(want).filter(([k, v]) => Number.isFinite(row[k]) && !near(row[k], v, 0.006)).map(([k, v]) => `${k} ${row[k]}, from the record ${v}`);
  if (row.q4 !== undefined) out.push('q4, quarterly earnings per share without an official source');
  return out;
}

/** Whether the loss of the year and the result of the newest quarter are those of the record, both after the definition of profit the row names. */
function lossYearFits(state, record) {
  const a = record.annual || {}, q = record.timeseries || {}, own = figure(a.annualOpInc?.[0]) === null ? 'netIncome' : 'operatingIncome', [year, now] = own === 'netIncome' ? ['annualNetIncome', 'netIncomeQ'] : ['annualOpInc', 'opIncQ'];
  const at = (box, field) => { const v = figure(box[field]?.[0]); return v === null ? null : `${v > 0 ? 'profit' : v < 0 ? 'loss' : 'zero'} ${box[field + 'Ends']?.[0]?.slice(0, 10) ?? null}`; }, shown = (x) => (x ? `${x.result} ${x.end}` : null);
  return state?.definition === own && state.year?.result === 'loss' && shown(state.year) === at(a, year) && shown(state.quarter) === at(q, now);
}

// Which figure a reason calls unproven: the reason why a firm has no rank (with the metric that splits its ranking), and the labels of "… wird nicht gezeigt".
const GROWTH = ['revGrowthYoYPct', 'revGrowthPctUsed', 'g', 'g3', 'r40'], CASH_BRANCHES = ['health-care', 'software-comm-services'];
const HELD = { 'no-proven-growth': () => GROWTH, 'size-not-proven': () => ['marketCap', 'mc'], 'track-undecided': (board) => (CASH_BRANCHES.includes(board) ? ['fcfMarginPct', 'fcf', 'r40'] : ['ep', 'profitState']) };
const LABELS = { Umsatzwachstum: GROWTH.slice(0, 3), 'Umsatzwachstum über drei Jahre': ['g3'], 'P/E': ['pe'], 'Forward P/E': ['fpe'], 'P/S': ['ps'], 'EV/Sales': ['evs'], Dividendenrendite: ['dy'], 'Rule of 40': ['r40'], 'Abstand zum 52-Wochen-Hoch': ['d52'], 'Abstand zum Allzeithoch': ['ath'],
  'Kursänderung über 12 Monate': ['price12m'], 'Der Börsenwert': ['marketCap', 'mc'],
  // Names other rules write that act on official records too: frozen OTC closes, holds on prices, statements of a former group or withdrawn ones. tests/official-reason-names.test.js takes them from their source.
  Börsenwert: ['marketCap', 'mc'], 'Der Kursvergleich': ['d0', 'c0', 'd1', 'c1'], Ausschüttungsquote: ['po'], Eigenkapitalrendite: ['roe'], Bruttomarge: ['gm'], 'Free-Cash-Flow-Marge': ['fcf', 'fcfMarginPct'] };

/** Whether a growth is the one of the record to a period end, against the same period a year before. */
function growsTo(record, end, shown) {
  return [['year', record.annual?.annualRevEnds], ['quarter', record.timeseries?.revenueQEnds]].some(([basis, ends]) => (ends || []).some((e) => {
    const days = (Date.parse(end) - Date.parse(e)) / 86400000, now = atEnd(record, basis, end), before = days > 330 && days < 400 ? atEnd(record, basis, e.slice(0, 10)) : null;
    return now !== null && before > 0 && near(shown, (now / before - 1) * 100, 0.06);
  }));
}

/**
 * A reason "not proven" beside a filled value of the same figure. A proven figure of another period may stay, when the reason names its end.
 * @param {object} row A row of any file. @param {object} record Its official record. @param {Array<object>} held Rows of its listing in excluded.json.
 * @returns {Array<{field: (string|null), why: string}>} What contradicts; no field where a sentence names a figure nobody has classed.
 */
function contradictions(row, record, held) {
  const out = [], add = (field, why) => out.push({ field, why }), filled = (k) => { const v = row[k]; return Number.isFinite(v) || (v !== null && typeof v === 'object'); }, shown = (k) => (typeof row[k] === 'object' ? JSON.stringify(row[k]) : row[k]);
  for (const { reason, board, reasonText } of held) {
    for (const k of (HELD[reason]?.(board) || []).filter(filled)) add(k, `${k} ${shown(k)} beside the reason ${reason}`);
    if (reason !== 'newest-report-without-growth') continue;
    const [, d, m, y] = /gilt für das \S+ bis (\d\d)\.(\d\d)\.(\d{4})/.exec(reasonText || '') || [];
    for (const k of ['revGrowthYoYPct', 'g'].filter(filled)) if (!y || !growsTo(record, `${y}-${m}-${d}`, row[k])) add(k, `${k} ${row[k]}, whose period the reason does not name`);
  }
  for (const text of [].concat(row.aus || [], row.financialDataReasons || [])) {
    // Sentence by sentence: the reason of an old quote names its day first and the empty value after it.
    for (const sentence of String(text).split(/(?<=\.) +(?=[A-ZÄÖÜ])/)) for (const label of / (?:wird|werden) nicht gezeigt/.test(sentence) ? sentence.split(/ (?:wird|werden) nicht gezeigt/)[0].split(/, | und /) : []) {
      if (!Object.hasOwn(LABELS, label)) add(null, `"${text.slice(0, 80)}" names a figure nobody has classed`);
      else for (const k of LABELS[label].filter(filled)) add(k, `${k} ${shown(k)} beside "${text.slice(0, 80)}"`);
    }
  }
  for (const [k, v] of Object.entries(row.fieldStatus || {})) if (v?.presence === 'missing' && filled(k)) add(k, `${k} ${shown(k)} marked as missing`);
  if (row.revGrowthReason && filled('revGrowthYoYPct')) add('revGrowthYoYPct', `revGrowthYoYPct ${row.revGrowthYoYPct} beside revGrowthReason`);
  if (row.marketCapLowerBound) for (const k of ['marketCap', 'mc'].filter(filled)) add(k, `${k} ${row[k]} beside its lower bound`);
  return out;
}

const MANY = 20, FEW = 5; // a rule that is wrong hits many listings or a whole file, and then no figure of the run is to be trusted
const MADE_OF = { revGrowthYoYPct: ['revGrowthPctUsed', 'r40'], g: ['r40'], fcfMarginPct: ['r40'], fcf: ['r40'] };
/** Empties a figure in a row, with what the row says about its period or state and what it adds up from it. A row of the filter leaves an empty figure out. */
function emptied(row, field) {
  for (const k of MADE_OF[field] || []) if (Number.isFinite(row[k])) emptied(row, k);
  if (typeof row.t !== 'string') {
    row[field] = null;
    if (field === 'revGrowthYoYPct') for (const k of ['revGrowthBasis', 'revGrowthPeriodEnd', 'revGrowthPriorPeriodEnd', 'revGrowthSourcePeriodEnd', 'revGrowthSourcePriorPeriodEnd']) if (k in row) row[k] = k === 'revGrowthBasis' ? 'none' : null;
    if (field === 'profitState') delete row.profitState;
    return;
  }
  delete row[field]; delete row[{ g3: 'g3b', dy: 'dyb' }[field]];
  const state = { pe: 'peSt', dy: 'dySt' }[field];
  if (state && state in row) row[state] = 'unbekannt';
  if (row.peSt !== 'verlust' && !['ps', 'evs', 'pe', 'gm', 'r40', 'fcf'].some((k) => Number.isFinite(row[k]))) delete row.zb;
}

/** Compares one row with the record of its listing. @returns {string[]} What differs. */
function differences(row, record) {
  const out = [], cap = figure(record.marketCap), shownCap = row.marketCap ?? row.mc;
  if (Number.isFinite(shownCap) && (cap === null || !near(shownCap / cap, 1, 1e-3))) out.push(`market value ${shownCap}, in the record ${cap}`);
  const margin = figure(record.metrics?.fcfMarginTTM), shownMargin = row.fcfMarginPct ?? row.fcf;
  if (Number.isFinite(shownMargin) && (margin === null || !near(shownMargin, margin, 0.06))) out.push(`free cash flow margin ${shownMargin}, in the record ${margin}`);
  const gross = figure(record.metrics?.grossMargin);
  if (Number.isFinite(row.gm) && (gross === null || !near(row.gm, gross, 0.06))) out.push(`gross margin ${row.gm}, in the record ${gross}`);
  const sales = (figure(record.equityValue) ?? NaN) / figure(record.metrics?.revenueTTM), earnings = figure(record.metrics?.pe);
  if (Number.isFinite(row.ps) && !near(row.ps, sales, 0.006)) out.push(`P/S ${row.ps}, from the record ${sales}`);
  if (Number.isFinite(row.pe) && (earnings === null || !near(row.pe, earnings, 0.006))) out.push(`P/E ${row.pe}, in the record ${earnings}`);
  for (const [key, field] of [['evs', 'enterpriseToRevenue'], ['dy', 'dividendYield']]) {
    const official = figure(record.metrics?.[field]);
    if (Number.isFinite(row[key]) && (official === null || !near(row[key], official, 0.006))) out.push(`${key} ${row[key]}, in the record ${official}`);
  }
  if (row.peSt === 'verlust' && record.metrics?.pe?.loss !== true) out.push('a loss the record does not carry');
  const newest = record.meta?.mostRecentQuarter?.slice(0, 10), year = record.annual?.annualRevEnds?.[0]?.slice(0, 10), paid = record.metrics?.dividendYield?.periodEnd;
  if (row.t) for (const [keys, end, right] of [[['ps', 'evs', 'pe', 'gm', 'r40', 'fcf'], 'zb', newest], [['g3'], 'g3b', year], [['dy'], 'dyb', paid]]) {
    const shown = keys.filter((k) => Number.isFinite(row[k])).concat(end === 'zb' && row.peSt === 'verlust' ? 'peSt' : []); // a loss is a statement about the twelve months
    if (shown.length ? !right || row[end] !== right : row[end] !== undefined) out.push(`${end} ${row[end]} beside ${shown.join(', ') || 'no figure'}, in the record ${right}`);
  }
  const price = record.price?.regularMarketPrice, high = figure(record.metrics?.fiftyTwoWeekHigh);
  if (Number.isFinite(row.d52) && !near(row.d52, Math.min(0, (price / (high ?? NaN) - 1) * 100), 0.006)) out.push(`d52 ${row.d52}, from the record's price ${price} and high ${high}`);
  for (const key of ['po', 'roe']) if (Number.isFinite(row[key])) out.push(`${key} ${row[key]}, which has no official figure`);
  if (Number.isFinite(row.revGrowthYoYPct) && row.revGrowthSourcePeriodEnd !== undefined) {
    const beside = row.revGrowthBasis === 'quarter' && row.revGrowthSourcePeriodEnd === record.timeseries?.revenueQEnds?.[0]?.slice(0, 10) ? printedBeside(record) : null;
    const now = atEnd(record, row.revGrowthBasis, row.revGrowthSourcePeriodEnd), before = atEnd(record, row.revGrowthBasis, row.revGrowthSourcePriorPeriodEnd) ?? (beside?.end === row.revGrowthSourcePriorPeriodEnd ? beside.value : null);
    if (now === null || !(before > 0) || !near(row.revGrowthYoYPct, (now / before - 1) * 100, 0.06)) {
      out.push(`growth ${row.revGrowthYoYPct} (${row.revGrowthBasis} to ${row.revGrowthSourcePeriodEnd}), in the record ${now} against ${before}`);
    }
  }
  if (Number.isFinite(row.g) && !isGrowthOf(record, row.g)) out.push(`growth ${row.g}, which no two figures of the record give`);
  if (row.profitState !== undefined && !lossYearFits(row.profitState, record)) out.push(`profitState ${JSON.stringify(row.profitState)}, not what the record says`);
  if (row.quarterJump !== undefined && !(row.quarterJump?.end && row.quarterJump.end === provenNewestQuarter(record)?.end)) out.push(`quarterJump ${JSON.stringify(row.quarterJump)}, without evidence for that quarter in the record`);
  const years = record.annual?.annualRev || [], three = (Math.cbrt((figure(years[0]) ?? NaN) / (figure(years[3]) ?? NaN)) - 1) * 100;
  if (Number.isFinite(row.g3) && !near(row.g3, three, 0.006)) out.push(`three-year growth ${row.g3}, from the record ${three}`);
  return out.concat(valuationDifferences(row, record, cap), derivedDifferences(row, record), unknownNumbers(row).map((k) => `${k}, a number nobody has classed`));
}

/**
 * Checks a finished export.
 * @param {string} v1 Folder of the export.
 * @param {string} corpus Folder of the official records.
 * @param {{scoring?: boolean, list?: string, repair?: boolean}} [opt] scoring: the folder is outputs/hypergrowth, whose top files are published too, without the marks.
 *   list: excluded.json with the reasons, when it lies elsewhere. repair: a single figure beside a reason that calls it unproven is an alert instead of an error; a pattern stays an error.
 * @returns {{errors: string[], files: number, rows: number, compared: number, alerts: Array<{ticker: string, field: (string|null), file: string, why: string}>, emptied: Map<string, string>}}
 *   No error means it may be published, with the texts of emptied in place of those files. Nothing is written here.
 */
function checkExport(v1, corpus, { scoring = false, list = path.join(v1, 'excluded.json'), repair = false } = {}) {
  const alerts = [], shown = {}, changed = new Map();
  const errors = [], records = new Map();
  let files = 0, rows = 0, compared = 0, scored = 0;
  for (const f of fs.readdirSync(corpus)) {
    if (!f.endsWith('.json') || isMetadataSnapshot(f)) continue;
    const s = JSON.parse(fs.readFileSync(path.join(corpus, f), 'utf8'));
    if (!isOfficialRecord(s)) errors.push(`corpus: ${f} is no official record`);
    records.set(s.meta.ticker, s);
  }
  if (!records.size) errors.push('corpus: no record');
  const held = new Map(); // one that cannot be read is refused below
  try { for (const r of fs.existsSync(list) ? JSON.parse(fs.readFileSync(list, 'utf8')).rows : []) for (const leg of [r, ...(r.beine || [])]) held.set(leg.ticker, (held.get(leg.ticker) || []).concat(leg)); } catch { held.clear(); }
  const visit = (node, at, name, mode, whole) => {
    if (node === null || typeof node !== 'object') {
      if (typeof node === 'string' && VENDOR.test(node) && !VENDOR_ALLOWED.test(at) && !LISTING_WORDS.test(at)) errors.push(`${at}: names the vendor: "${node.slice(0, 120)}"`);
      return;
    }
    if (Array.isArray(node)) { for (const x of node) visit(x, at, name, mode, whole); return; }
    const ticker = typeof node.ticker === 'string' ? node.ticker : typeof node.t === 'string' ? node.t : null;
    if (ticker && mode === 'rows' && !NAMES_ONLY.test(at)) {
      rows++;
      if (Number.isFinite(node.score) || Number.isFinite(node.sc)) scored++; // sc is the score of the filter
      const record = records.get(ticker);
      if (!scoring && Number.isFinite(node.score) && node.scoreSource !== 'official') errors.push(`${at}: ${ticker}: a score without the mark of its source`);
      if (!record && OTHERS[name]) { for (const k of Object.keys(node)) if (!OTHERS[name].includes(k)) errors.push(`${at}: ${ticker} has no official record, but shows ${k}`); }
      else if (!record) errors.push(`${at}: ${ticker} has no official record`);
      else {
        for (const d of differences(node, record)) errors.push(`${at}: ${ticker}: ${d}`);
        for (const k of Object.keys(node)) if (node[k] !== null) (shown[name + ' ' + k] ||= new Set()).add(ticker);
        const why = new Map(contradictions(node, record, held.get(ticker) || []).map((c) => [c.why, c.field]));
        if (!repair) for (const w of why.keys()) errors.push(`${at}: ${ticker}: ${w}`);
        else for (const [w, field] of why) { alerts.push({ ticker, field, file: name, why: w }); if (field) { emptied(node, field); changed.set(name, whole); } }
      }
      if (record && ['marketCap', 'mc', 'fcfMarginPct', 'fcf', 'gm', 'g', 'ep', 'cp', 'bp', 'nd', 'revGrowthYoYPct'].some((k) => Number.isFinite(node[k]))) compared++;
    }
    for (const [k, v] of Object.entries(node)) visit(v, `${at}.${k}`, name, mode, whole);
  };
  const walk = (dir, prefix) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = prefix + e.name;
      if (e.isDirectory()) { if (!scoring) walk(path.join(dir, e.name), name + '/'); continue; }
      const known = FILES.find(([re]) => re.test(name));
      if (!known) { errors.push(`${name}: a file nobody has classed`); continue; }
      files++;
      let content, text;
      try { text = fs.readFileSync(path.join(dir, e.name), 'utf8'); content = JSON.parse(text); } catch (err) { errors.push(`${name}: not readable (${err.message})`); continue; }
      scored = 0;
      visit(content, name, name, known[1], { content, text });
      if (!scoring && (scored || MARKED.test(name)) && !(content.figuresSource === 'official' && /^\d{4}-\d{2}-\d{2}$/.test(content.figuresAsOf || ''))) errors.push(`${name}: company figures in a file without the mark and the day of its figures`);
    }
  };
  walk(v1, '');
  if (!compared) errors.push('no figure of any row was compared');
  const listings = new Set(alerts.map((a) => a.ticker)), hit = {};
  for (const a of alerts) if (a.field) (hit[a.file + ' ' + a.field] ||= new Set()).add(a.ticker);
  const throughout = Object.keys(hit).filter((k) => hit[k].size >= FEW && hit[k].size === shown[k].size);
  if (listings.size > MANY || throughout.length) errors.push(`${listings.size} listings with a figure beside a reason that calls it unproven${throughout.length ? ', in every row that shows it: ' + throughout.join(', ') : ''}: a pattern, not a single row`);
  const form = ({ content, text }) => JSON.stringify(content, null, /^[[{]\r?\n/.test(text) ? 2 : 0) + (text.endsWith('\n') ? '\n' : '');
  return { errors, files, rows, compared, alerts, emptied: new Map([...changed].map(([name, was]) => [path.join(v1, name), form(was)])) };
}

/** Command line. @param {string[]} argv Arguments. @returns {number} Exit code. */
function main(argv) {
  const names = { '--v1': 'v1', '--corpus': 'corpus', '--scoring': 'scoring', '--side': 'side', '--report': 'report' }, opt = { v1: path.join(ROOT, 'outputs', 'findash-export', 'v1') };
  for (let i = 0; i < argv.length; i += 2) {
    if (!names[argv[i]] || !argv[i + 1]) { console.error('usage: official-export-check.js --corpus <folder> [--v1 <folder>] [--scoring <folder>] [--side <folder>] [--report <file>]'); return 2; }
    opt[names[argv[i]]] = argv[i + 1];
  }
  if (!opt.corpus) { console.error('usage: official-export-check.js --corpus <folder> [--v1 <folder>] [--scoring <folder>] [--side <folder>] [--report <file>]'); return 2; }
  const list = path.join(opt.v1, 'excluded.json'), folders = [['export', opt.v1, {}], ...(opt.scoring ? [['scoring', opt.scoring, { scoring: true, list }]] : [])];
  const runs = folders.map(([name, dir, more]) => [name, checkExport(dir, opt.corpus, { ...more, repair: !!opt.report })]), clean = () => !runs.some(([, r]) => r.errors.length);
  if (opt.side) { const errors = sideErrors(opt.side); runs.push(['side', { errors, files: fs.existsSync(opt.side) ? fs.readdirSync(opt.side).length : 0, rows: 0, compared: 0 }]); }
  for (const [name, r] of runs) {
    for (const e of r.errors.slice(0, 40)) console.error(`::error::[official-${name}] ${e}`);
    console.log(`[official-${name}] ${r.files} files, ${r.rows} rows, ${r.compared} with a figure compared, ${r.errors.length} refused`);
  }
  if (opt.report) {
    const alerts = runs.flatMap(([name, r]) => (r.alerts || []).map((a) => ({ ...a, file: name + '/' + a.file }))), written = clean();
    // Written only when nothing speaks against the export: a refused one stays as it is, for whoever looks for the cause.
    if (written) for (const [, r] of runs) for (const [file, text] of r.emptied || []) fs.writeFileSync(file, text);
    for (const a of alerts) console.log(`::warning::[official-export] ${a.ticker}: ${a.field || 'a sentence'} ${a.field && written ? 'emptied' : 'to be looked at'} in ${a.file}: ${a.why}`);
    fs.mkdirSync(path.dirname(opt.report), { recursive: true });
    fs.writeFileSync(opt.report, JSON.stringify({ schema: 'official-contradictions/v1', checkedAt: new Date().toISOString(), published: written, alerts }, null, 2) + '\n');
  }
  return clean() ? 0 : 1;
}

module.exports = { SIDE, checkExport, sideErrors, differences, contradictions, main };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
