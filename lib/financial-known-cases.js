'use strict';

// Exact issuer/period/value authority, following the Q4 hand-table overlay.
// Ratio detectors never acquire permission to edit a cell.
const { vendorStore, sourceText, priceReason } = require('./official-only.js');
const stored = require('../configs/financial-known-cases.json');
// Of a review hold only the price fields are left while the switch is on: prices still come from the vendor, its ratios are not shown.
const priceHold = (h) => {
  const metrics = h.metrics.filter((m) => m === 'fiftyTwoWeekHigh');
  return metrics.length || h.storeFields?.length ? [{ ...h, metrics, reason: priceReason([...metrics, ...(h.storeFields || [])]) }] : [];
};
const table = vendorStore(stored, { ...stored, cases: [], coverage: [], reviewHolds: (stored.reviewHolds || []).flatMap(priceHold), metricHolds: [],
  // Statements of a former group or withdrawn by the firm are wrong in the filings too; these holds stay.
  quarantines: stored.quarantines.filter((q) => q.foreignFigures === true || q.withdrawnFigures === true).map((q) => ({ ...q, reason: sourceText(q.reason) })) });
const { comparisonDataDay } = require('./comparison-ends.js');
const { HOLD_REASON } = require('./statement-currency-hand-table.js');
const valueOf = row => typeof row === 'number' ? row : row?.value;
const allowed = new Set(['revenueQ', 'grossProfitQ', 'opIncQ']);
// Annual holds retain their no-gap rule; sourced numeric replacements use the quarterly cell path.
const annual = new Set(['annualRev', 'annualGP', 'annualOpInc', 'annualNetIncome']);
const monetaryAnnual = new Set(['annualRev', 'annualOpInc', 'annualNetIncome', 'annualGP', 'annualFCF', 'annualOCF',
  'annualCostOfRevenue', 'annualSBC', 'annualRnD', 'annualCapex', 'annualSGA', 'annualDepreciation',
  'annualDividendsPaid', 'annualRepurchase', 'annualNetCommonStockIssuance', 'annualBalance']);
const monetaryBalance = new Set(['totalCash', 'totalDebt', 'totalAssets', 'accountsReceivable', 'netPPE',
  'currentAssets', 'currentLiabilities', 'totalLiabilities', 'totalEquity']);
const date = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
// Vendor scalars a metric hold may withhold (read only by display columns, never by the score).
// grossMargin since 19.12.2026 (W13): Harley-Davidson's consolidated income statement (10-Q, page 3) has no gross profit
// line, and neither of the two recomputations checked (motorcycles only 22.9 %, total revenue against motorcycle cost
// 31.5 %) gives the vendor's 19.677 % (tests/hand-table-w13-20261219.test.js).
// pe since 21.12.2026: the vendor's trailingPE (pull-yahoo.js, summaryDetail.trailingPE, passed through unchanged) is wrong
// for eight listings per the companies' filings (seven far off the filed earnings per share, one positive despite a filed
// annual loss); read by the filter export and, as a currency cross-check, the valuation export
// (tests/hand-table-kgv-20261221.test.js).
const METRIC_HOLDS = new Set(['ebitdaMargins', 'grossMargin', 'pe']);
// Fields a review hold may name (23.12.2026): ratios of a price and a figure per share or a share count, read by the filter
// export, and quarterlyEps, the vendor's earningsHistory, read by the valuation export (tests/hand-table-zahlen-20261223.test.js).
// fcfMarginTTM since 28.12.2026 (China Great Wall Securities): the vendor divides by a trailing revenue without the result of associates,
// while the annual revenue of this firm comes from its report. Unlike the ratios above the score reads this field, so the
// Rule-of-X axis of the held firm then counts growth alone, as for every firm without a margin.
const REVIEW_FIELDS = new Set(['fcfMarginTTM', 'priceSales', 'enterpriseToRevenue', 'pe', 'forwardPE', 'dividendYield', 'payoutRatio', 'fiftyTwoWeekHigh', 'quarterlyEps']);
// Outputs of the project's own price store a review hold may name as storeFields: the all-time high, filter/preisschritt.json and
// since 24.12.2026 price12m, whose jump guard sees factor 3 and more or a round split from 2:1, not a split of 1.4 or a spin-off.
const STORE_FIELDS = new Set(['ath', 'preisschritt', 'price12m']);
// Other listings of the same issuer carry the identical vendor packet (verified per alias).
const listings = x => [x.ticker, ...(x.listingAliases || [])];
const listed = (x, ticker) => listings(x).includes(ticker);
// Machine-readable codes for cells that become missing; the text is what the reader sees.
// Format of the holds the vendorGap branch writes: they retain the whole stored chain (Codex R5 on #116). Holds without it
// come from earlier heads of #116 and are not trusted (Codex R6 to R8).
const HOLD_FORMAT = 2;
const STAMP = Object.freeze({ holdFormat: HOLD_FORMAT });
const MISSING_REASONS = {
  'period-after-coverage': 'Quartalswert fehlt: neues Quartal nicht gegen Primärquelle geprüft; die Anbieterreihe dieser Firma hat eine falsche Basis.',
  'period-not-verified': 'Quartalswert fehlt: Periode nicht gegen Primärquelle geprüft; die Anbieterreihe dieser Firma hat eine falsche Basis.',
  'period-undated': 'Quartalswert fehlt: Wert ohne Periodendatum in einer Reihe mit belegten falschen Nullen; nicht gegen Primärquelle zuordenbar.',
  'vendor-value-changed': 'Quartalswert fehlt: Anbieterwert weicht vom geprüften Stand ab; nicht gegen Primärquelle geprüft.',
  'context-changed': 'Quartalswert fehlt: Währung, Quelle, Periode oder Einheit weichen vom geprüften Stand ab; nicht gegen Primärquelle geprüft.',
  'legacy-hold-unverified': 'Quartalswert fehlt: Eine ältere Zurückhaltung dieser Zelle ist nicht vollständig belegt; die Zelle bleibt leer, bis der Anbieter sie neu liefert.',
  'not-public-at-fetch': 'Quartalswert fehlt: Es ist nicht belegt, dass der geprüfte Wert beim Abruf des Datenpakets schon veröffentlicht war.',
  'annual-value-changed': 'Jahreswerte fehlen: Die Jahresreihe des Anbieters weicht vom geprüften Stand ab (neues Jahr, Neuausweis, Umsortierung oder Währung); nicht gegen Primärquelle geprüft.',
  'annual-older-than-cases': 'Jahreswert fehlt: älteres Jahr ohne geprüften Fall in einer Reihe mit korrigierten Jahreswerten; nicht gegen Primärquelle geprüft.',
  'annual-older-than-withheld': 'Jahreswert fehlt: Ein jüngeres Jahr dieser Reihe ist zurückgehalten; ältere Jahre werden nicht über die Lücke hinweg verglichen.',
  'statement-scale-changed': 'Jahreswert fehlt. Die Jahresrechnung des Anbieters weicht vom geprüften Stand ab (anderer Maßstab, neues Jahr oder Neuausweis). Die Umrechnung mit dem Faktor 10 gilt dann nicht mehr, und der Wert ist nicht gegen den Geschäftsbericht geprüft.',
  'statement-scale-unclassified': 'Jahreswert fehlt. Diese Jahreszeile ist für die Maßstabsregel noch nicht als Geldbetrag oder Ausnahme eingeordnet und wird bis zur Prüfung zurückgehalten.',
};

// Shown on a quarter the table fills because the vendor no longer delivers it (leading gap below).
// ponytail: 'nicht' instead of 'nicht mehr': the quarter may be dropped (PLUS, 22.10.2026) or not delivered yet (Kioxia, 07.11.2026).
const FILL_REASON = 'Quartalswert ergänzt: Der Anbieter liefert dieses Quartal nicht; der Wert stammt aus dem geprüften Abschluss der Firma.';
// Event texts of the leading gap: an empty series aligned with a filled one, and a quarter left unfilled.
const GAP_ALIGNED = 'Quartalswert fehlt: Der Anbieter liefert dieses Quartal nicht, und diese Reihe hat keinen Wert; die leere Zelle hält sie auf demselben Quartal wie die ergänzten Reihen.';
const GAP_UNFILLED = {
  undated: 'Quartal nicht ergänzt: Ohne Veröffentlichungsdatum der Quelle oder Abrufzeit des Datenpakets ist nicht belegt, dass der geprüfte Wert beim Abruf schon öffentlich war.',
  hole: 'Quartal nicht ergänzt: Zwischen dem geprüften Quartal und dem neuesten Anbieterquartal fehlt ein Quartal; die Reihe hätte sonst eine Lücke.',
  sibling: 'Quartal nicht ergänzt: Nicht jede Quartalsreihe der Firma mit Werten (Umsatz, Bruttogewinn, Betriebsergebnis) hat für dieses Quartal einen geprüften Wert; alle Reihen bleiben beim selben, älteren Quartal.',
  // Interior gap (07.11.2026): the quarter between two vendor quarters is not inserted.
  interiorHole: 'Quartal nicht eingefügt: Zwischen den beiden Nachbarquartalen des Anbieters fehlt mehr als dieses eine Quartal; die Reihe bleibt, wie der Anbieter sie liefert.',
  interior: 'Quartal nicht eingefügt: Die übrigen Quartalsreihen der Firma (Bruttogewinn, Betriebsergebnis, Nettoergebnis oder Berichtszeiträume) stehen nicht auf denselben Quartalen wie der Umsatz; die Reihe bleibt, wie der Anbieter sie liefert.',
};

// a's period contains b's (same start or same end) and is longer; sources without both periods are not compared.
const contains = (a, b) => !(a.start && a.end && b.start && b.end) ||
  (a.start <= b.start && a.end >= b.end && (a.start === b.start || a.end === b.end) && a.start + a.end !== b.start + b.end);
// A replacement traces to its own sources: one source value, a non-zero difference of two (longer period minus the
// shorter one it contains, e.g. year minus nine months), or an issuer-rounded source within its explicit roundingStep.
// Cases without a numeric source value are exempt (legacy entries). The traced period must end within a week of the
// case's period (52/53-week quarters end a few days off the calendar quarter); a source without an end is not checked.
const DAY = 864e5;
const annualStart = end => {
  const d = new Date(Date.parse(end) + DAY);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return d.toISOString().slice(0, 10);
};
const near = (end, c) => !end || Math.abs(Date.parse(end) - Date.parse(c.period)) <= 7 * DAY;
// The day a case's value became public: the latest date of its sources (a difference of two filings, e.g. year minus
// nine months, is known only once the later one is out). A source without a filing or publication date leaves it unknown.
const publicFrom = c => {
  const days = c.sources.map(s => s.filed ?? s.published);
  return days.every(date) ? days.sort().at(-1) : null;
};
// Statement periods are read by position (g31-recency drops every duration of a list of another length): each stored list of
// revenueQ, netIncomeQ and the quarterly series with values must be as long as its series and sit on the series' own ends,
// or on the revenue ends for a series without own ends, wherever an end is stored (Codex R2 to R4 on #116).
const periodsAligned = (ts, sp, ends) => ['revenueQ', 'grossProfitQ', 'opIncQ', 'netIncomeQ'].every(f => {
  if (!Array.isArray(sp?.[f]) || (['grossProfitQ', 'opIncQ'].includes(f) && !ts?.[f]?.length)) return true;
  const own = f !== 'revenueQ' && Array.isArray(ts?.[f + 'Ends']) ? ts[f + 'Ends'] : ends;
  return Array.isArray(ts?.[f]) && sp[f].length === ts[f].length && sp[f].every((e, k) => k >= own.length || e?.end === undefined || e.end === own[k]);
});
// W17: an inserted revenue quarter in a net income series with own ends. The empty cell, its end and its statement period go
// where the series' own dates put the quarter, so every stored value keeps its end; a quarter the series already has
// (within a week, like the revenue gap), or one older than all of its dated cells, changes nothing. ts and meta are the copies of the caller.
const insertOwnNetIncome = (ts, meta, cases) => {
  for (const c of cases) {
    const values = ts.netIncomeQ, ends = ts.netIncomeQEnds, periods = meta.statementPeriods?.netIncomeQ;
    if (!Array.isArray(values) || !Array.isArray(ends) || ends.length !== values.length || ends.some(end => end && near(end, c))) continue;
    const at = ends.findIndex(end => end && end < c.period);
    if (at < 0) continue;
    const ins = (arr, x) => [...arr.slice(0, at), x, ...arr.slice(at)];
    ts.netIncomeQ = ins(values, null); ts.netIncomeQEnds = ins(ends, c.period);
    if (Array.isArray(periods) && periods.length === values.length) {
      meta.statementPeriods = { ...meta.statementPeriods, netIncomeQ: ins(periods, { end: c.period, duration: '3M', currency: c.currency, unit: 'currency', basis: 'hand-table' }) };
    }
  }
};
// Same start: the difference ends where the longer period ends; same end: the day before the shorter one starts.
const diffEnd = (a, b) => a.start === b.start ? a.end : b.start && new Date(Date.parse(b.start) - DAY).toISOString().slice(0, 10);
/** Find the source operands accepted by the existing difference trace.
 * @param {object} c Hand-table case.
 * @returns {object[]|null} Minuend and subtrahend, or null.
 */
function differenceOperands(c) {
  if (!Number.isFinite(c.replacementValue) || c.replacementValue === 0) return null;
  const src = c.sources.filter(s => Number.isFinite(s.value));
  for (const a of src) for (const b of src) {
    if (contains(a, b) && a.value - b.value === c.replacementValue && near(diffEnd(a, b), c)) return [a, b];
  }
  return null;
}
const traceable = c => {
  const src = c.sources.filter(s => Number.isFinite(s.value)), r = c.replacementValue;
  return r === null || !src.length || src.some(s => s.value === r && near(s.end, c)) ||
    differenceOperands(c) !== null ||
    src.some(s => near(s.end, c) && Number.isFinite(s.roundingStep) && s.roundingStep > 0 && s.value % s.roundingStep === 0 &&
      Math.abs(r - s.value) <= s.roundingStep / 2);
};

/** Validate exact, source-backed correction authority.
 * @param {object} config Hand table.
 * @returns {object} Validated table, or throws.
 */
function validateTable(config) {
  if (config?.schemaVersion !== 1 || !Array.isArray(config.cases) || !Array.isArray(config.quarantines) ||
      !Array.isArray(config.coverage)) {
    throw new Error('Invalid financial hand table');
  }
  const keys = new Set(), caseIds = new Set(), basisWrong = new Set(), covered = new Set();
  if (config.statementScales !== undefined && !Array.isArray(config.statementScales)) throw new Error('Invalid statement scales');
  // Check before alias validation: the scale loop reads input and cannot preserve earlier holds.
  for (const c of config.statementScales || []) {
    const conflicts = c && listings(c).some(t =>
      config.cases.some(other => annual.has(other.field) && other.replacementValue === null && listed(other, t)) ||
      config.quarantines.some(q => listed(q, t)));
    if (conflicts) throw new Error('Statement scale conflicts with an annual hold or quarantine: ' + c.caseId);
  }
  const primaries = new Set([...config.cases, ...config.coverage, ...config.quarantines,
    ...(Array.isArray(config.periodLabels) ? config.periodLabels : []), ...(config.statementScales || [])].map(x => x?.ticker));
  const badAliases = x => x.listingAliases !== undefined && (!Array.isArray(x.listingAliases) ||
    x.listingAliases.some(a => typeof a !== 'string' || !a || primaries.has(a)));
  for (const c of config.cases) {
    const key = `${c.ticker}|${c.field}|${c.period}`;
    if (!c.caseId || !c.ticker || !(allowed.has(c.field) || annual.has(c.field)) || !date(c.period) ||
        c.periodType !== (annual.has(c.field) ? '12M' : '3M') ||
        !/^[A-Z]{3}$/.test(c.currency) ||
        // vendorGap (07.11.2026): the vendor leaves this quarter empty or omits it; the case names no vendor figure (null).
        !(c.vendorGap === undefined ? Number.isFinite(c.expectedBadValue)
          : c.vendorGap === true && c.expectedBadValue === null && c.field === 'revenueQ' && Number.isFinite(c.replacementValue) && c.replacementValue !== 0) ||
        !(c.replacementValue === null || Number.isFinite(c.replacementValue)) ||
        !c.reason || !c.sources?.length || c.sources.some(s => !/^https:\/\//.test(s.url) || !s.quote || !s.page) ||
        listings(c).some(t => keys.has(`${t}|${c.field}|${c.period}`)) || caseIds.has(c.caseId)) {
      throw new Error('Invalid or duplicate financial case: ' + key);
    }
    // An alias that is also another case's primary ticker would silently merge two issuers.
    if (badAliases(c)) throw new Error('Invalid financial listing alias: ' + key);
    if (c.legacyNativeHoldRevision !== undefined &&
        (!allowed.has(c.field) || typeof c.legacyNativeHoldRevision !== 'string' || !c.legacyNativeHoldRevision)) {
      throw new Error('Invalid legacy native hold: ' + key);
    }
    // index = position in an undated vendor series (newest first); it is used only when the series has no dates.
    if (annual.has(c.field) && (!Number.isInteger(c.index) || c.index < 0)) {
      throw new Error('Invalid annual cell (needs index): ' + key);
    }
    // Numeric annual authority is explicit, in native base currency units, for one dated fiscal year.
    // Legacy quarterly source tracing remains shared below; new annual cases cannot use its legacy exemption.
    if (annual.has(c.field) && c.replacementValue !== null &&
        (c.replacementValue === 0 || c.unit !== 'currency' || c.sources.some(src =>
          !Number.isFinite(src.value) || src.currency !== c.currency || src.unit !== c.unit ||
          !date(src.start) || !date(src.end) || src.end !== c.period || src.start > src.end ||
          !Number.isFinite(Date.parse(src.start)) || !Number.isFinite(Date.parse(src.end)) ||
          new Date(src.start).toISOString().slice(0, 10) !== src.start ||
          new Date(src.end).toISOString().slice(0, 10) !== src.end ||
          src.start !== annualStart(c.period)))) {
      throw new Error('Invalid annual replacement source, period, currency or unit: ' + key);
    }
    // A confirmed cell must say so: a vendor value copied into replacementValue under a "korrigiert" reason is an entry error.
    if ((c.expectedBadValue === c.replacementValue) !== /bestätigt:/.test(c.reason)) throw new Error('Invalid confirmed cell (value and reason disagree): ' + key);
    if (!traceable(c)) throw new Error('Replacement matches no source value: ' + key);
    for (const t of listings(c)) keys.add(`${t}|${c.field}|${c.period}`);
    caseIds.add(c.caseId);
    // A non-null value (replaced, or confirmed with expectedBadValue === replacementValue) gives the table
    // authority over the whole series, so it needs coverage; a null replacement withholds one false value.
    // cellOnly (22.12.2026): the vendor's series is right except for this one period (reversed sign), so the case replaces that
    // cell alone; the other cells and later periods stay open. Only an operating income or a gross profit
    // taken from a dated filing may say so.
    if (c.cellOnly !== undefined && (c.cellOnly !== true || !['opIncQ', 'annualOpInc', 'grossProfitQ', 'annualGP'].includes(c.field) || !c.replacementValue ||
        c.replacementValue === c.expectedBadValue || !c.sources.some(s => Number.isFinite(s.value) && s.accession && date(s.filed)))) {
      throw new Error('Invalid cellOnly case: ' + key);
    }
    // scopeBreak (28.12.2026): this year and all older ones count a business the newer years leave out. Every annual row of the series says so.
    if ((c.scopeBreak !== undefined && (c.scopeBreak !== true || c.field !== 'annualRev' || c.replacementValue !== null)) ||
        (c.field === 'annualRev' && config.cases.some(o => o.field === c.field && o.scopeBreak !== c.scopeBreak && listings(c).some(t => listed(o, t))))) {
      throw new Error('Invalid scopeBreak case: ' + key);
    }
    if (allowed.has(c.field) && c.replacementValue !== null && !c.cellOnly) for (const t of listings(c)) basisWrong.add(`${t}|${c.field}`);
  }
  // A series whose vendor basis is wrong is covered only through its last verified period.
  for (const v of config.coverage) {
    const last = config.cases.filter(c => c.ticker === v.ticker && c.field === v.field).map(c => c.period).sort().at(-1);
    const key = `${v.ticker}|${v.field}`;
    if (!allowed.has(v.field) || !date(v.coversThrough) || v.coversThrough !== last || covered.has(key) || badAliases(v)) {
      throw new Error('Invalid financial coverage (bad or duplicate): ' + key);
    }
    for (const t of listings(v)) covered.add(`${t}|${v.field}`);
  }
  for (const key of basisWrong) if (!covered.has(key)) throw new Error('Missing financial coverage: ' + key);
  // One series has one authority: a cellOnly case beside coverage or an ordinary annual case would leave its rule unclear.
  const single = config.cases.find(c => c.cellOnly && (listings(c).some(t => covered.has(`${t}|${c.field}`)) ||
    config.cases.some(o => !o.cellOnly && o.field === c.field && annual.has(c.field) && listings(c).some(t => listed(o, t)))));
  if (single) throw new Error('cellOnly case in a series with full authority: ' + single.caseId);
  for (const q of config.quarantines) {
    if (!q.caseId || !q.ticker || !q.reason || !q.sources?.length || !q.fingerprint?.length ||
        q.fingerprint.some(a => !Array.isArray(a.path) || !a.path.length || a.expected === undefined)) {
      throw new Error('Invalid financial quarantine');
    }
    // A misspelt flag would silently leave the ratios of a firm with withdrawn statements visible (filter export).
    if (Object.keys(q).some(k => /withdraw/i.test(k) && (k !== 'withdrawnFigures' || q[k] !== true))) throw new Error('Invalid withdrawnFigures flag: ' + q.caseId);
  }
  // Label authority is deliberately separate: it never grants value/coverage authority.
  if (config.periodLabels !== undefined && !Array.isArray(config.periodLabels)) throw new Error('Invalid period labels');
  const labelKeys = new Set(), labelIds = new Set(caseIds);
  const labelPrimaries = new Set([...primaries, ...(config.periodLabels || []).map(c => c?.ticker)]);
  const isoDay = d => date(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
  for (const c of config.periodLabels || []) {
    const text = x => typeof x === 'string' && x.trim().length > 0;
    const key = `${c?.ticker}|${c?.field}|${c?.period}`;
    if (!c || !text(c.caseId) || !text(c.ticker) || c.field !== 'revenueQ' || c.periodType !== '3M' ||
        !isoDay(c.period) || !isoDay(c.reportedPeriodEnd) || !near(c.reportedPeriodEnd, c) ||
        !/^[A-Z]{3}$/.test(c.currency) || !Number.isFinite(c.verifiedValue) || c.verifiedValue < 0 || !text(c.reason) ||
        !Array.isArray(c.sources) || !c.sources.length || c.sources.some(s => !s ||
          !/^https:\/\/[^/\s]+\/\S+$/.test(s.url) || !text(s.page) || !text(s.quote) ||
          (s.value !== undefined && !Number.isFinite(s.value)) || (s.end !== undefined && !isoDay(s.end)) ||
          (s.start !== undefined && (!isoDay(s.start) || !isoDay(s.end) || s.start >= s.end))) ||
        (c.listingAliases !== undefined && (!Array.isArray(c.listingAliases) ||
          c.listingAliases.some(a => !text(a) || labelPrimaries.has(a)) || new Set(c.listingAliases).size !== c.listingAliases.length)) ||
        Object.keys(c).some(k => !['caseId', 'ticker', 'listingAliases', 'field', 'periodType', 'period',
          'reportedPeriodEnd', 'currency', 'verifiedValue', 'reason', 'sources'].includes(k)) || labelIds.has(c.caseId)) {
      throw new Error('Invalid period label: ' + key);
    }
    if (listings(c).some(t => labelKeys.has(`${t}|${c.field}|${c.period}`))) throw new Error('Duplicate period label: ' + key);
    // A source value can be the quarter itself or an explicitly documented year-minus-nine-months pair.
    const src = c.sources;
    if (!src.some(s => s.value === c.verifiedValue && s.end === c.reportedPeriodEnd) &&
        !src.some(a => src.some(b => isoDay(a.start) && a.start === b.start && isoDay(b.end) &&
          a.end === c.reportedPeriodEnd && b.end < a.end && Number.isFinite(a.value) && Number.isFinite(b.value) &&
          a.value - b.value === c.verifiedValue))) throw new Error('Period label matches no source value: ' + key);
    if (config.cases.some(v => v.field === c.field && v.period === c.period && listings(c).some(t => listed(v, t)) &&
        (v.currency !== c.currency || v.replacementValue !== c.verifiedValue))) throw new Error('Contradictory period label: ' + key);
    for (const t of listings(c)) labelKeys.add(`${t}|${c.field}|${c.period}`);
    labelIds.add(c.caseId);
  }
  const scaleTickers = new Set(), scaleIds = new Set([...labelIds, ...config.quarantines.map(q => q.caseId)]);
  for (const c of config.statementScales || []) {
    const text = x => typeof x === 'string' && x.trim().length > 0;
    const unique = xs => Array.isArray(xs) && xs.every(text) && new Set(xs).size === xs.length;
    if (!c || !text(c.caseId) || scaleIds.has(c.caseId) || !text(c.revision) || !text(c.ticker) ||
        !/^[A-Z]{3}$/.test(c.currency) || !Number.isFinite(c.factor) || c.factor <= 1 ||
        c.basis !== 'five independently proven lines' || !text(c.reason) || badAliases(c) ||
        new Set(listings(c)).size !== listings(c).length || listings(c).some(t => scaleTickers.has(t)) ||
        [...config.cases, ...config.coverage, ...config.quarantines, ...(config.periodLabels || [])].some(other =>
          other.ticker !== c.ticker && listings(other).some(t => listings(c).includes(t))) ||
        !unique(c.scale) || !unique(c.balance?.keys) || !unique(c.exempt) ||
        c.scale.some(f => !monetaryAnnual.has(f) || c.exempt.includes(f)) ||
        c.balance.keys.some(k => !monetaryBalance.has(k) || c.exempt.includes('annualBalance.' + k)) ||
        !Array.isArray(c.anchors) || !c.anchors.length) throw new Error('Invalid statement scale: ' + c?.caseId);
    const lines = new Set(), cells = new Set();
    for (const a of c.anchors) {
      const key = a?.line + (a?.key ? '.' + a.key : ''), cell = key + '|' + a?.period;
      const ref = a?.caseId && config.cases.find(v => v.caseId === a.caseId);
      const expected = ref ? ref.expectedBadValue : a?.expectedBadValue;
      const proven = ref ? ref.replacementValue : a?.provenValue;
      const sources = ref ? ref.sources : a?.sources;
      if (!a || !['annualRev', 'annualNetIncome', 'annualBalance.totalAssets', 'annualSBC', 'annualOCF'].includes(key) ||
          !c.scale.includes(a.line) || (a.key && !c.balance.keys.includes(a.key)) || !isoDay(a.period) || cells.has(cell) ||
          (a.line === 'annualRev' ? !ref || ref.field !== a.line || ref.period !== a.period || ref.currency !== c.currency ||
            !listings(c).every(t => listings(ref).includes(t)) : a.caseId !== undefined) ||
          !Number.isFinite(expected) || expected === 0 || !Number.isFinite(proven) || proven !== expected * c.factor ||
          !Array.isArray(sources) || !sources.length || sources.some(s => !s ||
            !/^https:\/\/[^/\s]+\/\S+$/.test(s.url) || !(Number.isInteger(s.page) && s.page > 0 || text(s.page)) || !text(s.quote) ||
            s.value !== proven || s.unit !== 'currency' || s.currency !== c.currency || !isoDay(s.start) ||
            !isoDay(s.end) || s.end !== a.period || s.start !== annualStart(a.period))) {
        throw new Error('Invalid statement scale anchor: ' + cell);
      }
      lines.add(key); cells.add(cell);
    }
    if (lines.size !== 5) throw new Error('Statement scale needs five independently proven lines');
    scaleIds.add(c.caseId);
    for (const t of listings(c)) scaleTickers.add(t);
  }
  // Metric holds withhold one exact vendor scalar (metrics.<name>.value); they never replace it. A trailing P/E hold may
  // instead carry a band (21.12.2026, validBand and holdMatches below).
  if (config.metricHolds !== undefined && !Array.isArray(config.metricHolds)) throw new Error('Invalid metric holds');
  const holdKeys = new Set();
  for (const h of config.metricHolds || []) {
    const key = `${h?.ticker}|${h?.metric}`;
    if (!h || !h.caseId || scaleIds.has(h.caseId) || !h.ticker || !METRIC_HOLDS.has(h.metric) || !Number.isFinite(h.expectedBadValue) ||
        !h.reason || !h.revision || !date(h.verifiedAt) || !h.sources?.length ||
        h.sources.some(s => !/^https:\/\//.test(s?.url) || !s.quote || !s.page) || badAliases(h) ||
        listings(h).some(t => holdKeys.has(`${t}|${h.metric}`)) || !validBand(h)) throw new Error('Invalid metric hold: ' + key);
    for (const t of listings(h)) holdKeys.add(`${t}|${h.metric}`);
    scaleIds.add(h.caseId);
  }
  if (config.reviewHolds !== undefined && !Array.isArray(config.reviewHolds)) throw new Error('Invalid review holds');
  const reviewed = new Set();
  for (const h of config.reviewHolds || []) {
    const days = isoDay(h?.recheckBy) && isoDay(h.verifiedAt) ? (Date.parse(h.recheckBy) - Date.parse(h.verifiedAt)) / 864e5 : NaN;
    if (!h || !h.caseId || scaleIds.has(h.caseId) || !h.ticker || badAliases(h) || listings(h).some(t => reviewed.has(t)) ||
        !Array.isArray(h.metrics) || (!h.metrics.length && !h.storeFields?.length) || listings(h).some(t => h.metrics.some(m => holdKeys.has(`${t}|${m}`))) || new Set(h.metrics).size !== h.metrics.length || h.metrics.some(m => !REVIEW_FIELDS.has(m)) ||
        (h.storeFields !== undefined && (!Array.isArray(h.storeFields) || !h.storeFields.length || new Set(h.storeFields).size !== h.storeFields.length || h.storeFields.some(m => !STORE_FIELDS.has(m)))) ||
        !(days > 0 && days <= 183) || !h.reason || !h.revision || !h.sources?.length ||
        (h.seenValue !== undefined && !(h.metrics.length === 1 && h.seenValue > 0)) ||
        h.sources.some(s => !/^https:\/\//.test(s?.url) || !s.quote || !s.page)) throw new Error('Invalid review hold: ' + h?.ticker);
    for (const t of listings(h)) reviewed.add(t);
    scaleIds.add(h.caseId);
  }
  return config;
}
validateTable(stored);

/** Fields of a known firm that stay empty until a person has checked the vendor's basis (23.12.2026: Bosch after one share became
 * 20; the P/E of 000990.SZ). No value, period or date releases them: only removing the table row does, and a passed recheckBy only
 * reports (stale event below, lib/handtabellen-fristen.js).
 * @param {string} ticker Listing.
 * @param {object} config Hand table.
 * @returns {object|null} Row of reviewHolds, or null.
 */
const reviewHold = (ticker, config = table) => (config.reviewHolds || []).find(h => listed(h, ticker)) || null;
/** Whether a review hold also covers an output of the project's own price store (Bosch, 23.12.2026: the Mumbai line kept closes per
 * old share beside new ones). @param {string} ticker Listing. @param {string} field One of STORE_FIELDS. @returns {boolean} */
const storeHeld = (ticker, field) => reviewHold(ticker)?.storeFields?.includes(field) === true;

/** Whether a metric hold's optional band is well formed (21.12.2026, P/E only).
 * A band hold withholds every vendor value within plus or minus band of expectedBadValue, because a trailing P/E moves with
 * the price at every pull while the vendor's wrong earnings stay. It needs a recheck date at most 31 days after verifiedAt.
 * @param {object} h Metric hold.
 * @returns {boolean} True without a band, or with a valid band and recheck date.
 */
function validBand(h) {
  if (h.band === undefined && h.recheckBy === undefined) return true;
  // A real calendar day only (Date.parse would roll 2026-02-30 over to 02.03.), and a finite number as band (review #220 P3-02).
  const day = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z')) &&
    new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
  if (h.metric !== 'pe' || typeof h.band !== 'number' || !(h.band > 0 && h.band < 1) || !(h.expectedBadValue > 0) ||
      !day(h.recheckBy) || !day(h.verifiedAt)) return false;
  const days = (Date.parse(h.recheckBy) - Date.parse(h.verifiedAt)) / 864e5;
  return days > 0 && days <= 31;
}

const BAND_EPSILON = 1e-9;

/** Whether a vendor value falls under a metric hold: the exact checked value, or within the band of a band hold.
 * @param {object} h Metric hold.
 * @param {*} value Vendor value.
 * @returns {boolean} True when the hold withholds this value.
 */
function holdMatches(h, value) {
  if (h.band === undefined) return value === h.expectedBadValue;
  // Both edges are inside; the tolerance absorbs float rounding (1.5 x 14144.037 gives a ratio of 0.5000000000000002, review #220 P2-01).
  return Number.isFinite(value) && value > 0 && Math.abs(value / h.expectedBadValue - 1) <= h.band + BAND_EPSILON;
}

// ccyAmbiguous means the vendor omitted financialCurrency and the pull fell back to the trading
// currency. Resolved only for a company the vendor places in the United States whose listing trades
// in USD on a US exchange (not proof of USD statements); a case then applies only with its own
// verified currency USD and only in a covered series (case loop). Anything else stays withheld.
const usdListing = m => m.tradingCurrency === 'USD' && m.tradingCurrencyAssumed === false && m._ccyMissingCompletely !== true &&
  m.country === 'United States' &&
  /^(NYSE|NYSE American|NYSEArca|NasdaqGS|NasdaqGM|NasdaqCM|Cboe US)$/.test(m.exchangeName || '');

/** Currency envelope the hand table applies a case under (also read by the source lamps).
 * @param {object} s Snapshot.
 * @returns {object|null} { currency, stored, factor }, or null when no case may apply.
 */
function envelope(s) {
  const m = s?.meta;
  if (!m || m.fxConversionFailed || (m.ccyAmbiguous && !usdListing(m)) || (m.source && !/^yahoo/i.test(m.source))) return null;
  if (m.fxConverted === true) {
    if (m.reportingCurrency !== 'USD' || !(m.fxRateApplied > 0) || !Number.isFinite(m.fxRateApplied)) return null;
    return { currency: m.reportingCurrencyOriginal, stored: 'USD', factor: m.fxRateApplied };
  }
  return { currency: m.reportingCurrency, stored: m.reportingCurrency, factor: 1 };
}

function matchesQuarantine(snapshot, q) {
  const annual = q.fingerprint.filter(a => a.path[0] === 'annual');
  const other = q.fingerprint.filter(a => a.path[0] !== 'annual');
  if (!other.every(a => a.path.reduce((v, k) => v?.[k], snapshot) === a.expected)) return false;
  if (!annual.length) return true;
  const rows = snapshot.annual?.[annual[0].path[1]];
  return Array.isArray(rows) && rows.some((_, i) => annual.every(a => {
    const field = a.path[1], end = snapshot.annual[field + 'Ends']?.[i];
    return valueOf(snapshot.annual[field]?.[i]) === a.expected && (!end || end === q.annualPairPeriod);
  }));
}

/** Withhold the fields of a review hold, whatever their value.
 * @param {object} snapshot Any snapshot; it is not changed.
 * @param {Function} emit Receives every decision.
 * @param {object} config Hand table.
 * @returns {object} The same snapshot, or a copy with the held fields empty.
 */
function applyReviewHold(snapshot, emit, config = table) {
  const ticker = snapshot?.meta?.ticker, review = reviewHold(ticker, config);
  let out = snapshot;
  for (const metric of (review?.metrics || []).filter(m => m !== 'quarterlyEps')) {
    const row = out.metrics?.[metric], stored = row?.financialMissing;
    const vendor = stored?.caseId === review.caseId ? stored.originalVendorRow : row ?? null;
    out = { ...out, metrics: { ...out.metrics, [metric]: { ...(row && typeof row === 'object' ? row : {}), value: null,
      financialMissing: { reasonCode: 'metric-held', reason: review.reason, caseId: review.caseId, originalVendorRow: vendor, revision: review.revision } } } };
    emit({ ticker, caseId: review.caseId, container: 'metrics', field: metric, status: 'missing', reasonCode: 'metric-held',
      reason: review.reason, oldValue: valueOf(vendor) ?? null, newValue: null });
    // 25.12.2026: seenValue is the wrong vendor value on the day of the check. Once the vendor has moved clearly away from it, the hold may
    // no longer be needed; the field stays empty and the log asks for a new check.
    const now = valueOf(vendor);
    if (review.seenValue > 0 && Number.isFinite(now) && !(now > review.seenValue / 1.3 && now < review.seenValue * 1.3)) emit({ ticker, caseId: review.caseId,
      container: 'metrics', field: metric, status: 'stale', reasonCode: 'metric-value-changed',
      reason: 'Zurückgehaltene Kennzahl weicht deutlich vom geprüften falschen Anbieterwert ab; sie bleibt leer, bitte prüfen, ob die Sperre noch nötig ist.', oldValue: now, newValue: null });
  }
  if (review && comparisonDataDay() > review.recheckBy) emit({ ticker, caseId: review.caseId, container: 'metrics', status: 'stale', reasonCode: 'metric-recheck-due',
    reason: 'Zurückgehaltene Kennzahlen sind älter als ihr Prüfdatum und bleiben leer; bitte gegen die Meldungen der Firma prüfen.', recheckBy: review.recheckBy });
  return out;
}

/** Apply only fingerprinted known cases without mutating input.
 * @param {object} snapshot Canonical Yahoo snapshot.
 * @param {object} options Optional validated table and event callback.
 * @returns {object} Snapshot and audit events.
 */
function applyFinancialCases(snapshot, options = {}) {
  const config = options.table ? validateTable(options.table) : table;
  const env = envelope(snapshot), ticker = snapshot?.meta?.ticker;
  const events = [];
  let out = snapshot;
  // onEvent runs once at the end, so a leading-gap fill (below) can still move earlier events to output positions.
  const emit = event => { events.push(event); };
  for (const q of config.quarantines.filter(q => q.ticker === ticker)) {
    // The three independent anchors identify this actual contaminated packet.
    // Merely being this ticker, or a large ratio, never quarantines another row.
    const matches = matchesQuarantine(snapshot, q);
    // A drifted fingerprint never releases the hold silently: it stays until a human re-verifies.
    // A stored issue of the same hold is refreshed when its reason or sources were re-checked (TYG, 22.10.2026).
    const stored = out.meta.financialDataIssue;
    if (stored?.caseId !== q.caseId || stored.reason !== q.reason || JSON.stringify(stored.sources) !== JSON.stringify(q.sources)) {
      out = { ...out, meta: { ...out.meta, financialDataIssue: {
        caseId: q.caseId, reason: q.reason, sources: q.sources,
      } } };
    }
    emit({ ticker, caseId: q.caseId, status: 'quarantined', reason: q.reason });
    if (!matches) emit({ ticker, caseId: q.caseId, status: 'stale', reasonCode: 'quarantine-fingerprint-changed',
      reason: 'Datenpaket weicht vom geprüften Fingerabdruck ab; Sperre bleibt bis zur erneuten Prüfung.' });
  }
  // Metric holds (IONQ, 24.10.2026): only the exact checked vendor value is withheld. ponytail: a different vendor
  // value is logged for a human but shown, because the TTM scalar moves every quarter; a stale hold would hide it.
  for (const h of (config.metricHolds || []).filter(h => listed(h, ticker))) {
    const row = snapshot.metrics?.[h.metric];
    const held = row?.financialMissing?.caseId === h.caseId && valueOf(row) === null;
    if (!held && !holdMatches(h, valueOf(row))) {
      emit({ ticker, caseId: h.caseId, container: 'metrics', field: h.metric, status: 'stale', reasonCode: 'metric-value-changed',
        reason: 'Kennzahl weicht vom geprüften Anbieterwert ab; nicht zurückgehalten, bitte neu prüfen.', oldValue: valueOf(row) ?? null });
      continue;
    }
    if (!held) out = { ...out, metrics: { ...out.metrics, [h.metric]: { ...(row && typeof row === 'object' ? row : {}), value: null,
      financialMissing: { reasonCode: 'metric-held', reason: h.reason, caseId: h.caseId, originalVendorRow: row, revision: h.revision } } } };
    emit({ ticker, caseId: h.caseId, container: 'metrics', field: h.metric, status: 'missing', reasonCode: 'metric-held',
      reason: h.reason, oldValue: held ? valueOf(row.financialMissing.originalVendorRow) : valueOf(row), newValue: null });
    // A band hold never lives unchecked: once the run day (RUN_DATE_UTC, else the UTC clock day) passes recheckBy, the value
    // stays withheld (an empty field, never a wrong number) and a stale event asks a human to check it against the filings again.
    // The run day, not the vendor's pull date: a row that is not re-pulled would otherwise never come due.
    if (h.band !== undefined) {
      if (comparisonDataDay() > h.recheckBy) emit({ ticker, caseId: h.caseId, container: 'metrics',
        field: h.metric, status: 'stale', reasonCode: 'metric-recheck-due',
        reason: 'Zurückgehaltene Kennzahl ist älter als ihr Prüfdatum; bitte gegen die Meldungen der Firma neu prüfen.', recheckBy: h.recheckBy });
    }
  }
  out = applyReviewHold(out, emit, config);
  const write = (field, i, row, container = 'timeseries') => {
    if (out === snapshot) out = { ...snapshot };
    if (out[container] === snapshot[container]) out[container] = { ...snapshot[container] };
    if (out[container][field] === snapshot[container][field]) out[container][field] = snapshot[container][field].slice();
    out[container][field][i] = row;
  };
  // Unverified vendor cells become missing (never a fallback 0) and are counted as stale.
  // stamp: extra fields of the hold (the vendorGap branch writes { holdFormat: HOLD_FORMAT }).
  const missing = (event, reasonCode, reason = MISSING_REASONS[reasonCode], status = 'stale', vendorRow, stamp) => {
    if (event.container === 'annual') reason = reasonCode === 'period-undated'
      ? 'Jahreswert fehlt: Periodenende nicht belegt; keine Zuordnung zur Handtabelle möglich.'
      : reason.replace(/^Quartalswert/, 'Jahreswert');
    const stored = snapshot[event.container][event.field][event.index];
    const row = vendorRow === undefined ? stored : vendorRow;
    // Also rewrite when the result still holds a value (review D15 H1): after a table revision change the
    // case loop unwraps an old hold and may refill the cell before the no-gap lock withholds it again.
    if (stored?.financialMissing?.reasonCode !== reasonCode ||
        valueOf(out?.[event.container]?.[event.field]?.[event.index]) != null ||
        (vendorRow !== undefined && stored?.financialMissing?.revision !== config.revision) ||
        (stamp && stored?.financialMissing?.holdFormat !== stamp.holdFormat)) {
      // A withheld cell must not keep an older correction marker (its reason would be shown).
      const { financialCorrection, ...rest } = row && typeof row === 'object' ? row : {};
      write(event.field, event.index, { ...rest, value: null,
        financialMissing: { reasonCode, reason, caseId: event.caseId,
          period: event.period, originalVendorRow: row,
          revision: config.cases.find(c => c.caseId === event.caseId)?.revision || config.revision, ...stamp } }, event.container);
    }
    emit({ ...event, status, reasonCode, reason, oldValue: valueOf(row), newValue: null });
  };
  // Every series with hand-table authority: a value without a usable period end (missing or
  // short *Ends array, undated entry) is withheld; covered series also withhold unverified periods.
  const fields = new Set([...config.coverage, ...config.cases].filter(x => listed(x, ticker)).map(x => x.field));
  for (const field of fields) {
    const container = annual.has(field) && config.cases.some(c => c.field === field && listed(c, ticker) && c.replacementValue !== null)
      ? 'annual' : 'timeseries';
    const rows = snapshot[container]?.[field], ends = snapshot[container]?.[field + 'Ends'];
    if (!Array.isArray(rows)) continue;
    const v = config.coverage.find(v => listed(v, ticker) && v.field === field);
    const verified = new Set(config.cases.filter(c => listed(c, ticker) && c.field === field).map(c => c.period));
    rows.forEach((row, i) => {
      const p = Array.isArray(ends) ? ends[i] : undefined;
      if ((v ? verified.has(p) : date(p)) || (valueOf(row) == null && !row?.financialMissing)) return;
      const event = { ticker, caseId: `${ticker}-${field}-${v ? 'coverage' : 'period'}`, container, field, period: p ?? null, index: i };
      missing(event, !v ? 'period-undated' : date(p) && p > v.coversThrough ? 'period-after-coverage' : 'period-not-verified');
    });
  }
  // Annual cells: a dated series is matched by fiscal-year end, an undated one by position plus the exact
  // vendor value. Fail closed per series (ticker + field): if any case no longer matches (restatement, reordering,
  // other currency, no usable envelope; on an undated series also a new year in front), every present cell of the
  // series is withheld. A new year in front of a dated series is left open: its own row must hold it (CarMax, April 2027).
  for (const field of annual) {
    // A ticker without annual cases never reads its annual block.
    const own = config.cases.filter(c => c.field === field && c.replacementValue === null && listed(c, ticker));
    if (!own.length) continue;
    const rows = snapshot.annual?.[field], ends = snapshot.annual?.[field + 'Ends'];
    if (!Array.isArray(rows)) continue;
    const dated = Array.isArray(ends) && ends.some(date);
    // scopeBreak: the years are told apart by their dates, so a year end that is not the firm's, a repeated or unsorted year, or a known
    // amount in another place leaves open which side of the break a figure is on (blind reading of 28.12.2026: 30.12.2022 passed the row).
    const broken = own.filter(c => c.scopeBreak), misfit = broken.length > 0 && (
      (dated && ends.some((e, i) => !date(e) || e.slice(5) !== broken[0].period.slice(5) || (i > 0 && e >= ends[i - 1]))) ||
      rows.some((row, i) => valueOf(row) != null && broken.some(c => valueOf(row) === c.expectedBadValue * env?.factor && (dated ? ends[i] !== c.period : i !== c.index))));
    if (misfit || (dated && (ends.length !== rows.length || rows.some((_, i) => !date(ends[i]))))) {
      rows.forEach((row, i) => {
        if (valueOf(row) != null || row?.financialMissing) missing({ ticker, caseId: own[0].caseId,
          container: 'annual', field, period: date(ends?.[i]) ? ends[i] : null, index: i }, 'annual-value-changed');
      });
      continue;
    }
    const placed = own.map(c => ({ c, i: dated ? ends.indexOf(c.period) : c.index })).filter(({ i }) => i >= 0);
    // No such year, a vendor gap, or already withheld on an earlier pass (e.g. at pull time) is not a hit.
    const hits = placed.filter(({ i }) => valueOf(rows[i]) != null);
    const event = (c, i) => ({ ticker, caseId: c.caseId, container: 'annual', field, period: dated ? ends[i] ?? null : null, index: i });
    const drift = hits.find(({ c, i }) => !env || env.currency !== c.currency || valueOf(rows[i]) !== c.expectedBadValue * env.factor);
    const heldOpen = rows.find(r => r?.financialMissing?.reasonCode === 'annual-value-changed');
    if (drift || heldOpen) {
      const c = drift ? drift.c : { caseId: heldOpen.financialMissing.caseId };
      rows.forEach((row, i) => { if (valueOf(row) != null || row?.financialMissing) missing(event(c, i), 'annual-value-changed'); });
      continue;
    }
    for (const { c, i } of hits) {
      const row = rows[i];
      write(field, i, { ...(row && typeof row === 'object' ? row : {}), value: null,
        financialCorrection: { caseId: c.caseId, originalVendorRow: row, originalNativeValue: c.expectedBadValue,
          replacementNativeValue: null, nativeCurrency: c.currency, reason: c.reason, sources: c.sources,
          revision: config.revision } }, 'annual');
      emit({ ...event(c, i), period: c.period, status: 'missing', oldValue: valueOf(row), newValue: null });
    }
    // No gaps: every present cell older than the newest withheld year is withheld too, so a reader that skips
    // gaps never pairs non-adjacent years or shows an older year as the current one.
    // scopeBreak: every year up to the break is on its wrong side, also when the vendor leaves the years of the rows empty or out.
    const behind = broken.length && dated ? ends.findIndex(e => e <= broken.map(c => c.period).sort().at(-1)) : -1;
    const newest = behind >= 0 ? { c: broken[0], i: behind - 1 }
      : placed.filter(({ c, i }) => c.scopeBreak || valueOf(rows[i]) != null || rows[i]?.financialCorrection?.caseId === c.caseId)
        .sort((a, b) => a.i - b.i)[0];
    if (newest) rows.forEach((row, j) => {
      if (j > newest.i && !placed.some(p => p.i === j) && (valueOf(row) != null || row?.financialMissing)) {
        missing(event(newest.c, j), 'annual-older-than-withheld', newest.c.reason, 'missing');
      }
    });
  }
  const oldOtfHold = 'otf-vendor-annual-revenue-20261001';
  const otfAnnual = ticker === 'OTF' && out.meta.financialDataIssue?.caseId === oldOtfHold ? out?.annual?.annualRev : null;
  if (ticker === 'OTF' && out.meta.financialDataIssue?.caseId === oldOtfHold &&
      !config.quarantines.some(q => q.ticker === ticker) && Array.isArray(otfAnnual) && otfAnnual.length &&
      otfAnnual.every(row => valueOf(row) == null) &&
      otfAnnual.some(row => config.cases.some(c => c.ticker === ticker && c.field === 'annualRev' &&
        (row?.financialCorrection?.caseId === c.caseId || row?.financialMissing?.caseId === c.caseId)))) {
    const { financialDataIssue, ...meta } = out.meta;
    out = { ...out, meta };
    emit({ ticker, caseId: oldOtfHold, status: 'corrected', reasonCode: 'quarantine-superseded' });
  }
  // Point in time (G6/G7): a case fills a quarter the vendor leaves empty only in a snapshot fetched after its value was public.
  const fetched = Date.parse(out?.meta?.fetchedAt);
  const fetchDay = Number.isFinite(fetched) ? new Date(fetched).toISOString().slice(0, 10) : null;
  for (const c of config.cases.filter(c => (allowed.has(c.field) || annual.has(c.field) && c.replacementValue !== null) && listed(c, ticker))) {
    const container = annual.has(c.field) ? 'annual' : 'timeseries';
    const rows = snapshot[container]?.[c.field], ends = snapshot[container]?.[c.field + 'Ends'];
    if (!Array.isArray(rows) || !Array.isArray(ends)) continue;
    const matches = ends.map((p, i) => p === c.period ? i : -1).filter(i => i >= 0);
    if (!matches.length) continue;
    // vendorGap, cell present (Guotai Haitong and 360 ONE, 30.09.2025): an empty vendor cell of a covered series takes the
    // filed value once it was public at fetch time; a vendor figure that appears later is withheld, never kept or replaced.
    if (c.vendorGap) {
      const j = matches[0], value = c.replacementValue * (env?.factor ?? NaN);
      const gapEvent = { ticker, caseId: c.caseId, container, field: c.field, period: c.period, index: j };
      // The stored cell and every level under it: this case's own earlier fills and holds, down to the vendor cell. A revised row
      // refills an empty vendor cell (blind review of #116, M3); a vendor figure at the bottom stays withheld.
      const levels = row => {
        const out = [row];
        let cur = row;
        while (cur && typeof cur === 'object' && (cur.financialCorrection?.caseId === c.caseId || cur.financialMissing?.caseId === c.caseId)) {
          cur = (cur.financialCorrection?.caseId === c.caseId ? cur.financialCorrection : cur.financialMissing).originalVendorRow ?? null;
          out.push(cur);
        }
        return out;
      };
      // A hold retains the whole stored chain verbatim (Codex R5 on #116): the next pass re-checks every level against the
      // then current context, so no unresolved conflict is lost, and a conflict that became valid (a currency after the
      // conversion to USD) releases the cell. An own hold is not wrapped again while its tags equal those of its retained row;
      // a hold that carries a tag of its own, or an unstamped (older) hold, is kept as a whole, so nothing it holds is lost.
      const tagsOf = r => {
        if (!r || typeof r !== 'object') return '[]';
        const { value: _v, financialCorrection: _c, financialMissing: _m, ...t } = r;
        return JSON.stringify(Object.entries(t).sort(([a], [b]) => a.localeCompare(b)));
      };
      const kept = row => row?.financialMissing?.caseId === c.caseId && row.financialMissing.holdFormat === HOLD_FORMAT &&
        tagsOf(row) === tagsOf(row.financialMissing.originalVendorRow)
        ? row.financialMissing.originalVendorRow ?? null : row ?? null;
      const chain = levels(rows[j]), cur = chain.at(-1) ?? null;
      // Holds of this case written before the format stamp (earlier heads of #116) may have lost part of the chain they
      // retained, so no level under them proves anything (Codex R6 to R8 on #116): the cell stays empty, with an event, until
      // the vendor delivers it afresh (a fresh packet carries no own hold). Wrapping such a hold in a stamped one changes nothing.
      if (chain.some(r => r?.financialMissing?.caseId === c.caseId && r.financialMissing.holdFormat !== HOLD_FORMAT)) {
        for (const k of matches) missing({ ...gapEvent, index: k }, 'legacy-hold-unverified', undefined, undefined, kept(rows[k]), STAMP);
        continue;
      }
      // The same cell checks as the correction path below (Codex on #116, P1): a cell that names another currency, unit,
      // multiplier, period type or source is not the cell the filed value belongs to. They run on the stored cell and on every
      // origin cell under it before an earlier fill is recognised (Codex R2 and R3 on #116), so a fill on such a cell is withheld
      // however it was stored, and every cell on a duplicate comparison date is withheld, as in the correction path (R2, P3).
      const cellOk = row => !row || typeof row !== 'object' ||
        ((row.currency == null || row.currency === env?.stored) && (row.currencyUnit == null || row.currencyUnit === env?.stored) &&
         (row.unit == null || row.unit === 'currency' || row.unit === env?.stored) && (row.multiplier == null || row.multiplier === 1) &&
         (row.periodType == null || row.periodType === c.periodType) && (row.source == null || /^yahoo/i.test(row.source)));
      // A quarter whose statement periods cannot be mapped by position (a list of another length or on other ends) could pair a
      // stored half year with this quarter unseen, also when the quarter was inserted on an earlier pass (Codex R3 on #116, 2).
      if (!env || env.currency !== c.currency || matches.length !== 1 || !chain.every(cellOk) ||
          !periodsAligned(snapshot.timeseries, snapshot.meta?.statementPeriods, ends)) {
        for (const k of matches) missing({ ...gapEvent, index: k }, 'context-changed', undefined, undefined, kept(rows[k]), STAMP);
        continue;
      }
      if (valueOf(cur) != null) { missing(gapEvent, 'vendor-value-changed', undefined, undefined, cur, STAMP); continue; }
      const own = rows[j]?.financialCorrection?.caseId === c.caseId;
      // Point in time before reuse (Codex R3 on #116, 3): a stored fill whose source is not (or no longer) dated before the
      // fetch day is withheld with a reason; its own such hold is reported again; an empty cell simply stays empty.
      if (!fetchDay || !publicFrom(c) || publicFrom(c) >= fetchDay) {
        if ((own && valueOf(rows[j]) != null) || (rows[j]?.financialMissing?.caseId === c.caseId && rows[j].financialMissing.reasonCode === 'not-public-at-fetch')) {
          missing(gapEvent, 'not-public-at-fetch', undefined, undefined, kept(rows[j]), STAMP);
        }
        continue;
      }
      if (own && valueOf(rows[j]) === value) continue;
      if (cur?.financialMissing) continue;
      write(c.field, j, { ...(cur && typeof cur === 'object' ? cur : {}), value,
        financialCorrection: { caseId: c.caseId, originalVendorRow: cur ?? null, originalNativeValue: null,
          replacementNativeValue: c.replacementValue, nativeCurrency: c.currency, reason: c.reason, sources: c.sources,
          revision: c.revision || config.revision } }, container);
      emit({ ...gapEvent, status: 'corrected', reasonCode: 'vendor-gap-filled', oldValue: null, newValue: value });
      continue;
    }
    const i = matches[0], stored = rows[i];
    let row = stored;
    const event = { ticker, caseId: c.caseId, container, field: c.field, period: c.period, index: i };
    const holdIds = [c.caseId, `${ticker}-${c.field}-coverage`, `${ticker}-${c.field}-period`];
    // Numeric cases must not refill a cell withheld by an earlier annual path.
    const current = out[container][c.field][i];
    if (container === 'annual' && current?.financialMissing && (current !== stored || !holdIds.includes(current.financialMissing.caseId))) continue;
    if (holdIds.includes(row?.financialMissing?.caseId)) {
      const held = row.financialMissing;
      if (held.revision === (c.revision || config.revision) || !Object.hasOwn(held, 'originalVendorRow')) {
        missing(event, held.reasonCode); continue;
      }
      // Older failed checks may have nested the retained row; correction audit evidence stays intact.
      while (valueOf(row) === null && holdIds.includes(row?.financialMissing?.caseId) && Object.hasOwn(row.financialMissing, 'originalVendorRow')) {
        row = row.financialMissing.originalVendorRow;
      }
      if (holdIds.includes(row?.financialMissing?.caseId) && valueOf(row) !== null) {
        missing(event, 'vendor-value-changed', undefined, undefined, row); continue;
      }
      // The pull withholds before it converts the outer value, so the retained quarterly vendor row of a cell held only for
      // want of a checked case can still be native (Sundaram Finance, Codex T02 of 05.11.2026: 13,417,700,000 INR compared
      // with the USD packet). For exactly such a hold of this period, bring the checked native figure to packet units as the
      // correction path below does. A vendor-value-changed hold keeps needing legacyNativeHoldRevision (CIG-C, P177).
      if (!annual.has(c.field) && env && env.factor !== 1 && valueOf(row) === c.expectedBadValue && held.period === c.period &&
          ['period-not-verified', 'period-after-coverage'].includes(held.reasonCode)) row = { ...row, value: c.expectedBadValue * env.factor };
    }
    // A revised case can replace its own previously documented hold: an annual one from an older revision, a quarterly
    // one when the case now carries a value or a re-checked reason or source (Delivery Hero and 1088.HK, 04.11.2026: the
    // pull stores the held cell, and without this the stored hold kept the cell empty and its old text until a full pull).
    const correction = row?.financialCorrection;
    if (valueOf(row) === null && correction?.caseId === c.caseId && correction.replacementNativeValue === null &&
        (annual.has(c.field) ? correction.revision !== (c.revision || config.revision)
          : c.replacementValue !== null || correction.reason !== c.reason || JSON.stringify(correction.sources) !== JSON.stringify(c.sources)) &&
        correction.nativeCurrency === c.currency &&
        correction.originalNativeValue === c.expectedBadValue && Object.hasOwn(correction, 'originalVendorRow')) {
      row = correction.originalVendorRow;
      // The pull converts the outer value only, so a stored quarterly audit row can still be native: bring it to packet units.
      if (!annual.has(c.field) && env && valueOf(row) === correction.originalNativeValue) row = { ...row, value: c.expectedBadValue * env.factor };
    }
    const old = valueOf(row);
    const unitOk = !row || typeof row !== 'object' ||
      ((row.currency == null || row.currency === env?.stored) &&
       (row.currencyUnit == null || row.currencyUnit === env?.stored) &&
       (row.unit == null || row.unit === 'currency' || row.unit === env?.stored) &&
       (row.multiplier == null || row.multiplier === 1) && (row.periodType == null || row.periodType === c.periodType) &&
       (row.source == null || /^yahoo/i.test(row.source)));
    // An ambiguous-currency packet takes cases only in a covered series: every shown quarter is then an issuer value.
    const ambiguousUncovered = snapshot.meta?.ccyAmbiguous && !config.coverage.some(v => listed(v, ticker) && v.field === c.field);
    if (!env || ambiguousUncovered || env.currency !== c.currency || matches.length !== 1 || !unitOk) {
      for (const j of matches) missing({ ...event, index: j }, 'context-changed', undefined, undefined, j === i ? row : rows[j]);
      continue;
    }
    const replacement = c.replacementValue === null ? null : c.replacementValue * env.factor;
    // Already the issuer value: a confirmed cell (expectedBadValue === replacementValue) or an earlier pass.
    if (old === replacement && row !== stored) {
      write(c.field, i, row, container);
      emit({ ...event, status: replacement === null ? 'missing' : 'corrected', oldValue: valueOf(stored), newValue: replacement });
    }
    if (old === replacement) continue;
    // The pull scales the outer value only; these explicitly rechecked legacy holds retain native audit rows.
    const nativeHold = c.legacyNativeHoldRevision && row !== stored &&
      stored?.financialMissing?.revision === c.legacyNativeHoldRevision &&
      stored.financialMissing.reasonCode === 'vendor-value-changed' && stored.financialMissing.period === c.period &&
      old === c.expectedBadValue;
    if (old !== c.expectedBadValue * env.factor && !nativeHold) { missing(event, 'vendor-value-changed', undefined, undefined, row); continue; }
    write(c.field, i, { ...(row && typeof row === 'object' ? row : {}), value: replacement,
      financialCorrection: { caseId: c.caseId, originalVendorRow: row, originalNativeValue: c.expectedBadValue,
        replacementNativeValue: c.replacementValue, nativeCurrency: c.currency, reason: c.reason,
        sources: c.sources, revision: c.revision || config.revision } }, container);
    emit({ ...event, status: replacement === null ? 'missing' : 'corrected', oldValue: old, newValue: replacement });
  }
  // Leading gap (22.10.2026, PLUS): the vendor can stop delivering a quarter the table has verified (the pull trims the
  // empty newest row), so the case finds no cell and the board falls back to an older period. In a covered series a
  // source-backed case newer than the vendor's newest dated end fills that quarter from the issuer filing (G2). A vendor
  // end within a week of the case is the same quarter on a shifted date (52/53-week years), never a gap.
  // Interior gaps and undated or misaligned series stay as they are.
  // Readers pair revenueQ, grossProfitQ and opIncQ by position from index 0 (axes.js quarterOpMargins, lamps.js
  // newestQtrSuspect), and the vendor drops a quarter from all of them at once. So quarters are filled only if every one
  // of these series that carries a value has its own case for exactly those quarters; a series without any value (BDC
  // gross profit) gets an empty cell in front, so all ends stay aligned. Otherwise nothing is filled (review of #22).
  // Point in time (G6/G7): a case fills only a snapshot fetched after the day its value became public (fetchDay above).
  const gap = {}, unfilled = [];
  // Interior gap (07.11.2026, Chennai Petroleum 30.09.2025): the vendor omits one quarter between two of its dated quarters,
  // so the newest quarter has no year-ago partner. A vendorGap case of a covered revenue series inserts exactly that quarter
  // when both neighbours are one quarter away. Readers pair the series by position from index 0, so gross profit and
  // operating income (only when their ends equal the revenue ends), netIncomeQ (without own ends by position, with own ends
  // where its own dates put the quarter) and the statement periods get an empty cell; their values stay missing, never invented. Otherwise nothing changes and it is logged.
  for (const c of config.cases.filter(c => c.vendorGap && listed(c, ticker))) {
    const ts0 = out.timeseries || {}, rows = ts0.revenueQ, ends = ts0.revenueQEnds;
    if (!env || env.currency !== c.currency || !Array.isArray(rows) || !Array.isArray(ends) || rows.length !== ends.length ||
        !ends.every(date) || ends.includes(c.period)) continue;
    const pos = ends.findIndex(p => p < c.period);
    if (pos <= 0) continue; // newer than the newest quarter (leading gap) or older than the oldest: not an interior quarter
    const quarter = (a, b) => Math.abs(Date.parse(a) - Date.parse(b) - 91 * DAY) <= 7 * DAY;
    if (!quarter(ends[pos - 1], c.period) || !quarter(c.period, ends[pos])) { unfilled.push([c, GAP_UNFILLED.interiorHole]); continue; }
    if (!fetchDay || !publicFrom(c)) { unfilled.push([c, GAP_UNFILLED.undated]); continue; }
    if (publicFrom(c) >= fetchDay) continue;
    const sibs = ['grossProfitQ', 'opIncQ'].filter(f => Array.isArray(ts0[f]) && ts0[f].length);
    // Position-paired data without own ends must line up too (blind review of #116, N1): netIncomeQ as long as revenueQ or one
    // older cell longer, statement periods exactly as long as their series and on the revenue ends wherever an end is stored.
    // A shorter list cannot be shifted position-true (g31-recency drops every duration of a list of another length, so a
    // stored 6M would be lost): no insert, never a padded or invented duration (Codex R2 on #116, P2).
    const ni = ts0.netIncomeQ, sp = out.meta?.statementPeriods || {};
    const spOff = !periodsAligned(ts0, sp, ends);
    if (sibs.some(f => ts0[f].length !== ends.length || !Array.isArray(ts0[f + 'Ends']) || ts0[f + 'Ends'].join() !== ends.join()) ||
        (Array.isArray(ni) && !Array.isArray(ts0.netIncomeQEnds) && ni.length !== ends.length && ni.length !== ends.length + 1) || spOff) {
      unfilled.push([c, GAP_UNFILLED.interior]); continue;
    }
    const ins = (arr, x) => [...arr.slice(0, pos), x, ...arr.slice(pos)];
    const ts = { ...ts0 }, meta = { ...out.meta };
    ts.revenueQ = ins(rows, { value: c.replacementValue * env.factor, financialCorrection: { caseId: c.caseId, originalVendorRow: null,
      originalNativeValue: null, replacementNativeValue: c.replacementValue, nativeCurrency: c.currency, reason: c.reason,
      sources: c.sources, revision: c.revision || config.revision } });
    ts.revenueQEnds = ins(ends, c.period);
    for (const f of sibs) { ts[f] = ins(ts0[f], null); ts[f + 'Ends'] = ins(ts0[f + 'Ends'], c.period); }
    const shifted = ['revenueQ', ...sibs];
    if (Array.isArray(ts0.netIncomeQ) && !Array.isArray(ts0.netIncomeQEnds) && ts0.netIncomeQ.length >= pos) { ts.netIncomeQ = ins(ts0.netIncomeQ, null); shifted.push('netIncomeQ'); }
    else insertOwnNetIncome(ts, meta, [c]);
    if (meta.statementPeriods) {
      meta.statementPeriods = { ...meta.statementPeriods };
      for (const f of shifted) if (Array.isArray(meta.statementPeriods[f])) {
        meta.statementPeriods[f] = ins(meta.statementPeriods[f], { end: c.period, duration: '3M', currency: c.currency, unit: 'currency', basis: 'hand-table' });
      }
    }
    out = { ...out, timeseries: ts, meta };
    events.forEach((e, k) => {
      if (e.container === 'timeseries' && shifted.includes(e.field) && Number.isInteger(e.index) && e.index >= pos) events[k] = { ...e, index: e.index + 1 };
    });
    emit({ ticker, caseId: c.caseId, container: 'timeseries', field: 'revenueQ', period: c.period, index: pos, status: 'corrected',
      reasonCode: 'vendor-gap-filled', oldValue: null, newValue: c.replacementValue * env.factor });
    for (const f of sibs) emit({ ticker, caseId: c.caseId, container: 'timeseries', field: f, period: c.period, index: pos, status: 'missing',
      reasonCode: 'vendor-gap-aligned', reason: GAP_ALIGNED, oldValue: null, newValue: null });
  }
  for (const v of config.coverage.filter(v => listed(v, ticker))) {
    const rows = out.timeseries?.[v.field], ends = out.timeseries?.[v.field + 'Ends'];
    if (!env || !Array.isArray(rows) || !Array.isArray(ends) || !ends.length || rows.length !== ends.length ||
        !ends.every(date) || ends.some(p => p > ends[0])) continue;
    const due = config.cases.filter(c => listed(c, ticker) && c.field === v.field && c.replacementValue !== null &&
      c.currency === env.currency && c.period > ends[0] && !near(ends[0], c)).sort((a, b) => b.period.localeCompare(a.period));
    unfilled.push(...due.filter(c => !fetchDay || !publicFrom(c)).map(c => [c, GAP_UNFILLED.undated]));
    // ponytail: a case published on or after the fetch day was not public yet; it is simply not filled, nothing to log.
    const known = due.filter(c => fetchDay && publicFrom(c) && publicFrom(c) < fetchDay);
    // Each filled quarter follows the next older one (13 or 14 weeks in 52/53-week years), so no quarter is skipped.
    const chain = [...known.map(c => c.period), ends[0]];
    if (chain.every((p, k) => !k || Math.abs(Date.parse(chain[k - 1]) - Date.parse(p) - 91 * DAY) <= 7 * DAY)) gap[v.field] = known;
    else unfilled.push(...known.map(c => [c, GAP_UNFILLED.hole]));
  }
  const fills = Object.values(gap).find(f => f.length) || [], n = fills.length, ts0 = out?.timeseries || {};
  const series = [...allowed].filter(f => Array.isArray(ts0[f]) && ts0[f].length);
  // An empty series is aligned only while its own newest end (if any) is older than the filled quarters.
  const empty = f => ts0[f].every(r => valueOf(r) == null) && (!Array.isArray(ts0[f + 'Ends']) || !ts0[f + 'Ends'].length ||
    (date(ts0[f + 'Ends'][0]) && ts0[f + 'Ends'][0] < fills[n - 1].period && !near(ts0[f + 'Ends'][0], fills[n - 1])));
  const same = f => gap[f].map(c => c.period).join() === fills.map(c => c.period).join();
  if (n && !series.every(f => gap[f]?.length ? same(f) : empty(f))) {
    for (const c of Object.values(gap).flat()) unfilled.push([c, GAP_UNFILLED.sibling]);
  } else if (n) {
    const ts = { ...ts0 }, meta = { ...out.meta };
    // A netIncomeQ stored without own ends sits by position from index 0 beside revenueQEnds, at any length (the pull often
    // kept one older, empty cell more than revenueQ): it gets an empty cell in front whenever revenueQ shifts. With own ends
    // the empty cell goes where its own dates put the quarter, or nowhere if it already has that quarter.
    const shifted = [...series, ...(series.includes('revenueQ') && Array.isArray(ts.netIncomeQ) && !Array.isArray(ts.netIncomeQEnds) ? ['netIncomeQ'] : [])];
    for (const f of shifted) {
      ts[f] = [...(gap[f]?.length ? gap[f].map(c => ({ value: c.replacementValue * env.factor, financialCorrection: { caseId: c.caseId,
        originalVendorRow: null, originalNativeValue: null, replacementNativeValue: c.replacementValue, nativeCurrency: c.currency,
        reason: FILL_REASON, sources: c.sources, revision: c.revision || config.revision } })) : Array(n).fill(null)), ...ts[f]];
      if (Array.isArray(ts[f + 'Ends'])) ts[f + 'Ends'] = [...fills.map(c => c.period), ...ts[f + 'Ends']];
    }
    if (series.includes('revenueQ')) insertOwnNetIncome(ts, meta, fills);
    // Statement periods are position-aligned from index 0 like their series, so they shift the same way.
    const periods = meta.statementPeriods;
    if (periods) {
      meta.statementPeriods = { ...periods };
      for (const f of shifted) if (Array.isArray(periods[f])) meta.statementPeriods[f] = [...fills.map(c => ({
        end: c.period, duration: c.periodType, currency: c.currency, unit: 'currency', basis: 'hand-table' })), ...periods[f]];
    }
    out = { ...out, timeseries: ts, meta };
    // Earlier events of a shifted series move to their output positions, like the events below.
    events.forEach((e, k) => {
      if (e.container === 'timeseries' && shifted.includes(e.field) && Number.isInteger(e.index)) events[k] = { ...e, index: e.index + n };
    });
    for (const f of series) fills.forEach((c, index) => emit(gap[f]?.length
      ? { ticker, caseId: gap[f][index].caseId, container: 'timeseries', field: f, period: c.period, index, status: 'corrected',
        reasonCode: 'vendor-gap-filled', oldValue: null, newValue: gap[f][index].replacementValue * env.factor }
      : { ticker, caseId: c.caseId, container: 'timeseries', field: f, period: c.period, index, status: 'missing',
        reasonCode: 'vendor-gap-aligned', reason: GAP_ALIGNED, oldValue: null, newValue: null }));
  }
  // A quarter left unfilled is logged for a human (add the missing case or source date); no cell changes.
  for (const [c, reason] of unfilled) emit({ ticker, caseId: c.caseId, field: c.field, period: c.period, status: 'stale',
    reasonCode: 'vendor-gap-unfilled', reason });
  // Rebuild annotations from the exact current fingerprint, never from an earlier annotation.
  // No values, dates, correction events, missing reasons or coverage rules are changed here.
  const rows = out?.timeseries?.revenueQ, ends = out?.timeseries?.revenueQEnds;
  const labels = config.periodLabels?.filter(c => listed(c, ticker)) || [];
  const reported = Array.isArray(rows) && Array.isArray(ends) && rows.length === ends.length
    ? ends.map((p, i) => {
      const row = rows[i];
      if (!env || env.factor !== 1 || env.currency !== env.stored || snapshot.meta?.ccyAmbiguous ||
          ends.indexOf(p) !== ends.lastIndexOf(p) || (row && typeof row === 'object' &&
            ((row.currency != null && row.currency !== env.stored) || (row.currencyUnit != null && row.currencyUnit !== env.stored) ||
             (row.unit != null && row.unit !== 'currency' && row.unit !== env.stored) ||
             (row.multiplier != null && row.multiplier !== 1) || (row.periodType != null && row.periodType !== '3M') ||
             (row.source != null && !/^yahoo/i.test(row.source))))) return null;
      return labels.find(c => c.period === p && c.currency === env.currency && c.verifiedValue === valueOf(row))?.reportedPeriodEnd ?? null;
    }) : [];
  if (reported.some(Boolean)) out = { ...out, timeseries: { ...out.timeseries, reportedRevenueQEnds: reported } };
  else if (out?.timeseries && Object.hasOwn(out.timeseries, 'reportedRevenueQEnds')) {
    const { reportedRevenueQEnds, ...timeseries } = out.timeseries;
    out = { ...out, timeseries };
  }
  // Statement scale detection reads the input, before the numeric cases changed revenue.
  for (const rule of config.statementScales || []) {
    if (!listed(rule, ticker)) continue;
    const anchors = rule.anchors.map(a => {
      const c = a.caseId && config.cases.find(c => c.caseId === a.caseId);
      return c ? { ...a, expectedBadValue: c.expectedBadValue, provenValue: c.replacementValue, sources: c.sources } : a;
    });
    const periods = [...new Set(anchors.map(a => a.period))].sort().reverse();
    // The mapper and reload reader align COGS to revenue; this series has no own Ends array.
    const endsFor = field => {
      const own = snapshot.annual?.[field + 'Ends'];
      if (own !== undefined) return Array.isArray(own) ? own : [];
      return field === 'annualCostOfRevenue' && snapshot.annual[field]?.length === snapshot.annual.annualRev?.length &&
        Array.isArray(snapshot.annual.annualRevEnds) ? snapshot.annual.annualRevEnds : [];
    };
    const numericFields = new Set(config.cases.filter(c => listed(c, ticker) && annual.has(c.field) && c.replacementValue !== null).map(c => c.field));
    const lineId = a => a.line + (a.key ? '.' + a.key : '');
    const usableRow = row => !row || typeof row !== 'object' ||
      ((row.currency == null || row.currency === env?.stored) && (row.currencyUnit == null || row.currencyUnit === env?.stored) &&
       (row.unit == null || row.unit === 'currency' || row.unit === env?.stored) &&
       (row.multiplier == null || row.multiplier === 1) && (row.periodType == null || row.periodType === '12M') &&
       (row.source == null || /^yahoo/i.test(row.source)));
    const present = [];
    let valid = !!env && env.currency === rule.currency;
    for (const line of new Set(anchors.map(lineId))) {
      const own = anchors.filter(a => lineId(a) === line), field = own[0].line, key = own[0].key;
      const rows = snapshot.annual?.[field], ends = endsFor(field);
      let found = false;
      if (Array.isArray(rows)) rows.forEach((row, i) => {
        const v = key ? row?.[key] : valueOf(row);
        if (v == null) return;
        const a = own.find(a => a.period === ends?.[i]);
        // Unanchored older/undated cells are handled separately, never used as proof.
        if (!a) { if (periods.includes(ends?.[i])) valid = false; return; }
        found = true;
        if (!Number.isFinite(v) || !usableRow(row) || ends.indexOf(a.period) !== ends.lastIndexOf(a.period)) valid = false;
        present.push({ a, value: v });
      });
      if (!found) valid = false;
    }
    const newest = periods[0];
    if (rule.scale.some(field => snapshot.annual?.[field]?.some((row, i) =>
      (field === 'annualBalance' ? rule.balance.keys.some(k => row?.[k] != null) : valueOf(row) != null) &&
      endsFor(field)?.[i] > newest))) valid = false;
    const marker = snapshot.meta?.financialStatementScale;
    const marked = marker?.caseId === rule.caseId && marker?.revision === rule.revision;
    const unscaled = valid && present.every(({ a, value }) => value === a.expectedBadValue * env.factor);
    const scaled = valid && marked && present.every(({ a, value }) => value === a.provenValue * env.factor);
    const canScale = unscaled && !marked;
    if (!canScale && !scaled && marker?.caseId === rule.caseId) {
      const { financialStatementScale, ...meta } = out.meta;
      out = { ...out, meta };
    }
    const sources = anchors.flatMap(a => a.sources);
    const changedLines = new Set(), changedPeriods = new Set();
    for (const [field, rows] of Object.entries(snapshot.annual || {})) {
      if (!Array.isArray(rows) || field.endsWith('Ends') || rule.exempt.includes(field) || numericFields.has(field)) continue;
      const classified = rule.scale.includes(field);
      const ends = endsFor(field);
      rows.forEach((row, index) => {
        const period = ends?.[index] ?? null;
        const periodOk = periods.includes(period) && ends.indexOf(period) === ends.lastIndexOf(period);
        const unitOk = usableRow(row);
        if (scaled && classified && periodOk && unitOk) return;
        const keys = field === 'annualBalance' ? rule.balance.keys : [null];
        let next = row;
        const native = {};
        for (const key of keys) {
          const oldValue = key ? row?.[key] : valueOf(row);
          // Preserve vendor gaps and genuine zeros, including their original shapes.
          if (oldValue == null || oldValue === 0) continue;
          const a = anchors.find(a => a.line === field && (a.key || null) === key && a.period === period);
          const replacementNativeValue = a ? a.provenValue : oldValue / (env?.factor || 1) * rule.factor;
          const replacement = a ? a.provenValue * env?.factor : oldValue * rule.factor;
          const apply = canScale && classified && periodOk && unitOk && Number.isFinite(oldValue) && Number.isFinite(replacement);
          const reasonCode = classified ? 'statement-scale-changed' : 'statement-scale-unclassified';
          const reason = apply ? rule.reason : MISSING_REASONS[reasonCode];
          const audit = { caseId: rule.caseId, originalVendorRow: row,
            ...(a ? { originalNativeValue: a.expectedBadValue } : {}), replacementNativeValue,
            nativeCurrency: rule.currency, factor: rule.factor, reason, sources, revision: rule.revision };
          if (key) {
            if (next === row) next = { ...row };
            next[key] = apply ? replacement : null;
            native[key] = replacementNativeValue;
          } else if (apply) {
            next = typeof row === 'number' ? replacement : { ...row, value: replacement, financialCorrection: audit };
          } else {
            const { financialCorrection, ...rest } = row && typeof row === 'object' ? row : {};
            next = { ...rest, value: null, financialMissing: { reasonCode, reason, originalVendorRow: row,
              caseId: rule.caseId, revision: rule.revision, period } };
          }
          if (key) {
            if (apply) next.financialCorrection = { ...audit, replacementNativeValue: { ...native } };
            else {
              delete next.financialCorrection;
              next.financialMissing = { reasonCode, reason, originalVendorRow: row, caseId: rule.caseId, revision: rule.revision, period };
            }
          }
          emit({ ticker, caseId: rule.caseId, container: 'annual', field, ...(key ? { key } : {}), period, index,
            status: apply ? 'corrected' : 'stale', reasonCode: apply ? 'statement-scale' : reasonCode, reason,
            oldValue, newValue: apply ? replacement : null });
          if (apply) { changedLines.add(field + (key ? '.' + key : '')); changedPeriods.add(period); }
        }
        if (next !== row) write(field, index, next, 'annual');
      });
    }
    if (changedLines.size) out = { ...out, meta: { ...out.meta, financialStatementScale: {
      caseId: rule.caseId, revision: rule.revision, factor: rule.factor, basis: rule.basis, reason: rule.reason,
      lines: [...changedLines], periods: [...changedPeriods].sort().reverse(),
    } } };
  }
  // This numeric annual no-gap lock must stay last: no numeric-case field may change after it.
  // No gaps on the numeric annual path too (P99): once any year of a series with numeric annual authority is
  // withheld, every present older year is withheld, so revAcceleration() never pairs years across the hole.
  for (const field of annual) {
    const numeric = config.cases.filter(c => c.field === field && c.replacementValue !== null && !c.cellOnly && listed(c, ticker));
    // A ticker without numeric annual cases never reads its annual block.
    if (!numeric.length) continue;
    const rows = out?.annual?.[field], ends = out?.annual?.[field + 'Ends'];
    if (!Array.isArray(rows)) continue;
    // A present vendor year without its own case, newer than the oldest case (new year in front or inserted),
    // is in an unverified scale next to replaced years: withhold the whole series, as the null-annual path does
    // (review P50 round 2, finding 2). Uncovered years older than the oldest case are withheld one by one.
    const periods = new Set(numeric.map(c => c.period)), oldest = numeric.map(c => c.period).sort()[0];
    const at = j => Array.isArray(ends) ? ends[j] ?? null : null;
    const ownId = j => numeric.find(c => c.period === at(j))?.caseId || `${ticker}-${field}-period`;
    const uncovered = rows.map((row, j) => (valueOf(row) != null || row?.financialMissing && date(at(j)) && at(j) < oldest) &&
      !periods.has(at(j)) ? j : -1).filter(j => j >= 0);
    if (uncovered.some(j => !date(at(j)) || at(j) > oldest)) {
      rows.forEach((row, j) => {
        if (valueOf(row) != null || row?.financialMissing) missing({ ticker, caseId: ownId(j), container: 'annual',
          field, period: at(j), index: j }, 'annual-value-changed');
      });
      continue;
    }
    for (const j of uncovered) missing({ ticker, caseId: ownId(j), container: 'annual', field, period: at(j), index: j },
      'annual-older-than-cases', MISSING_REASONS['annual-older-than-cases'], 'missing');
    // V-B1c-1: an omitted vendor year has no marker, but still forbids pairing across the hole.
    const dated = rows.map((row, j) => ({ j, p: at(j) })).filter(x => date(x.p)).sort((a, b) => b.p.localeCompare(a.p));
    let gap = null;
    for (let j = 1; j < dated.length; j++) {
      const days = (Date.parse(dated[j - 1].p) - Date.parse(dated[j].p)) / DAY;
      if (days < 351 || days > 380) { gap = dated[j - 1].p; break; }
    }
    const omitted = [...periods].filter(p => p < dated[0]?.p && p >= oldest && !dated.some(x => x.p === p)).sort().at(-1);
    if (omitted && (!gap || omitted > gap)) gap = omitted;
    if (gap) for (const { j, p } of dated) {
      if (p < gap && valueOf(out.annual[field][j]) != null) missing({ ticker, caseId: ownId(j), container: 'annual',
        field, period: p, index: j }, 'annual-older-than-withheld', MISSING_REASONS['annual-older-than-withheld'], 'missing');
    }
    const fresh = out.annual[field];
    const held = fresh.findIndex(r => r?.financialMissing);
    if (held < 0) continue;
    fresh.forEach((row, j) => {
      if (j <= held || valueOf(row) == null) return;
      const p = Array.isArray(ends) ? ends[j] ?? null : null;
      // The cell's own case id keeps a second pass idempotent (its case loop sees its own hold).
      const own = numeric.find(c => c.period === p);
      missing({ ticker, caseId: own ? own.caseId : fresh[held].financialMissing.caseId, container: 'annual',
        field, period: p, index: j }, 'annual-older-than-withheld', MISSING_REASONS['annual-older-than-withheld'], 'missing');
    });
  }
  if (options.onEvent) events.forEach(e => options.onEvent(e));
  return { snapshot: out, events };
}

/** Collect visible German explanations for corrected or missing financial data.
 * @param {object} snapshot Prepared snapshot.
 * @returns {string[]} Distinct explanations.
 */
function financialReasons(snapshot) {
  const reasons = [];
  if (snapshot?.meta?.marketCapReason) reasons.push(snapshot.meta.marketCapReason);
  if (snapshot?.meta?.financialDataIssue?.reason) reasons.push(snapshot.meta.financialDataIssue.reason);
  if (snapshot?.meta?.financialStatementScale?.reason) reasons.push(snapshot.meta.financialStatementScale.reason);
  for (const m of Object.values(snapshot?.metrics || {})) {
    const reason = m?.financialMissing?.reason;
    if (reason && !reasons.includes(reason)) reasons.push(reason); // one hold can empty several metrics with one sentence
  }
  // A generic withheld-cell text names its period end: without it, an older withheld quarter read as the shown one
  // (PLUS, 23.10.2026: shown quarter 30.06.2026 verified, the hint was about 31.03.2025). Case texts name their own.
  const generic = new Set([GAP_ALIGNED, HOLD_REASON, ...Object.values(MISSING_REASONS).flatMap(r => [r, r.replace(/^Quartalswert/, 'Jahreswert')])]);
  const periods = new Map();
  for (const bundle of [snapshot?.timeseries, snapshot?.annual]) for (const rows of Object.values(bundle || {})) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const reason = row?.financialMissing?.reason || row?.financialCorrection?.reason || row?.exchangeFill?.reason;
      if (reason && !reasons.includes(reason)) reasons.push(reason);
      const p = generic.has(reason) && row?.financialMissing?.reason === reason ? row.financialMissing.period : null;
      if (date(p)) periods.set(reason, new Set([...(periods.get(reason) || []), p]));
    }
  }
  const de = p => p.split('-').reverse().join('.');
  return reasons.map(r => {
    const ps = [...(periods.get(r) || [])].sort().reverse().map(de);
    if (!ps.length) return r;
    return `${r} Das betrifft die Periode${ps.length > 1 ? 'n' : ''} mit Ende ${ps.length > 1 ? ps.slice(0, -1).join(', ') + ' und ' + ps.at(-1) : ps[0]}.`;
  });
}

const SCOPE_CHANGED = 'Umsatzwachstum über drei Jahre wird nicht gezeigt, weil der Anbieter die Jahresumsätze anders liefert als zuletzt geprüft. Sie bleiben leer, bis sie mit den Berichten der Firma verglichen sind.';

/** The one sentence for an empty three-year growth of a listing with scopeBreak rows, also when the vendor sends one of the years empty.
 * @param {object} snapshot Snapshot after applyFinancialCases.
 * @returns {string|null|undefined} undefined: the listing has no such row; null: the three years start after the break.
 */
function scopeBreakReason(snapshot) {
  const own = table.cases.filter(c => c.scopeBreak && listed(c, snapshot?.meta?.ticker));
  if (!own.length) return undefined;
  const rows = snapshot.annual?.annualRev, newest = snapshot.annual?.annualRevEnds?.[0];
  if (!Array.isArray(rows) || !rows.length) return null;
  if (rows.some(r => r?.financialMissing?.reasonCode === 'annual-value-changed')) return SCOPE_CHANGED;
  const last = own.map(c => c.period).sort().at(-1);
  return date(newest) && Number(newest.slice(0, 4)) - 3 > Number(last.slice(0, 4)) ? null : own[0].reason;
}

module.exports = { applyFinancialCases, applyReviewHold, scopeBreakReason, reviewHold, storeHeld, financialReasons, validateTable, table, MISSING_REASONS, HOLD_FORMAT, differenceOperands, envelope };
