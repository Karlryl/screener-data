#!/usr/bin/env node
'use strict';

// Additive filter feed. Official scores and ranks are copied, never recomputed.
const fs = require('node:fs');
const path = require('node:path');
const { writeJsonAtomic } = require('../lib/atomic-write.js');
const { fileMark, officialOnly, namesOnly, sourceText, NO_OFFICIAL } = require('../lib/official-only.js');
const { isMetadataSnapshot } = require('../lib/snapshot-fs.js');
const { prepareSnapshot, reportFinancial } = require('../lib/yahoo-q4-known-cases.js');
const { correctedBelowFloor, table: marketCapCases, priceAge, STALE_PRICE_SOURCE, STALE_PRICE_RETURN, STALE_PRICE_WEEKDAYS } = require('../lib/market-cap-guard.js');
const { norm, metricVal } = require('../src/scoring/snapshot.js');
const { annualPeriodEnds, staleReason, _tagesnummer, dataDay } = require('../lib/annual-pairs.js');
const { refutedGrowth } = require('../lib/refuted-figures.js');
const { normalizeCountry } = require('../src/scoring/country.js');
const { fcfMarginValid } = require('../src/scoring/engine.js');
const { revGrowthLevel, ruleOfX } = require('../src/scoring/axes.js');
const { winsorTailBounds } = require('../src/scoring/score.js');
const { route } = require('../src/scoring/router.js');
const { beurteileWaehrungsbeleg } = require('./write-findash-export.js');
const r40 = require('./write-rule40-export.js');
const { displayFor } = require('./update-ath-state.js');
const { mischVal, mischVerhaeltnisUnkorrigiert } = require('./write-board-history.js');
const { loadWatchlist } = require('../lib/watchlist-fs.js');
const { filterToAuthorizedUniverse } = require('../src/scoring/run-screener.js');
const { loadFrozenRuns, frozenReason, frozenFields, FROZEN_LABELS } = require('../lib/frozen-close.js');
const { shownGrowthHold, growthReason } = require('../lib/shown-growth-hold.js');
const { table: knownCases, storeHeld, reviewHold, scopeBreakReason } = require('../lib/financial-known-cases.js');
const { revGrowthLeg } = require('../lib/rev-growth-basis.js');
const { newerPeriodFacts, newerPeriodLabel, compactNewerPeriod, decodeNewerPeriod, reportCalendar } = require('../lib/stale-period.js'); // Stufe 4

const ROOT = path.resolve(__dirname, '..');
const nextReportOf = reportCalendar(path.join(ROOT, 'earnings-calendar.json')); // Stufe 4, the file the board writer reads
const SCHEMA = 'findash-export/v1';
// The master approved 6 MB for the complete universe; retain all fields. 18.11.2026: 6.5 MB for the FCF
// period and source labels (G31; measured +0.2 MB after compaction, base 5.8 MB). 19.12.2026: 8,000,000 bytes.
// The gh-pages file was 6,350,090 bytes on 18.12. (2.3 % under the former 6.5 MB cap, 20.6 % under 8,000,000;
// +28 KB a day from 17.11. to 05.12.). findash downloads this file in two places: the on-demand loader
// data-layer/screener-nachladen.js (fetchToFile of
// data-layer/screener-sync.js, SCREENER_MAX_BYTES 32 MiB since its #177, 05.12.2026) and the raw copy
// data-layer/antizyklisch/rohkopie.js (MAX_BYTES 12 MiB). The cap stays below both and below the old 8 MiB
// DEFAULT_MAX_BYTES of data-layer/http-get.js, so a reader still on that default keeps working (test in
// w6-filter-universe.test.js).
const MAX_BYTES = 8_000_000;
const ATH_RESEED = 'Abstand zum Allzeithoch wird nicht gezeigt, weil die alten Kurse dafür erst neu geprüft werden müssen.';
const { evProof, evUntested, evImpossible } = require('../lib/ev-proof.js');
const { loadContradictedHighs, highOlderThanPrice, HIGH_CONTRADICTED, HIGH_OLDER } = require('../lib/high52-check.js'); // interim until PR #264
const { splitBasisGaps, splitGapKey } = require('../lib/split-basis.js');
const ROW_KEYS = 't n b sc rk c rg s mc g g3 ps evs pe peSt fpe dy dySt po roe fcf fp fq r40 gm d52 ath asOf aus np evsSt zb g3b dyb'.split(' ');
const NUMBER_KEYS = 'sc rk mc g g3 ps evs pe fpe dy po roe fcf r40 gm d52 ath'.split(' ');
const STRING_KEYS = 'n b c rg s asOf fp fq zb g3b dyb'.split(' ');
const { RATE_FIELDS } = require('../lib/high52-check.js'); // on its own line: the import above changes with every rule on the high
const TWELVE_MONTHS = ['ps', 'evs', 'pe', 'gm', 'r40', 'fcf'];
const finite = Number.isFinite;
const round = v => {
  if (!finite(v)) return null;
  const rounded = Math.round(v * 100) / 100;
  return rounded === 0 && v !== 0 ? Number(v.toPrecision(2)) : rounded;
};
const text = v => typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ') : null;
// Plausibility ceilings (G2/T2: a value beyond them is withheld with a reason, never clipped or replaced).
const GM_MAX_ABS_PCT = 100;   // gross profit cannot exceed revenue; below -100 % the vendor margin is unverifiable
const DY_MAX_PCT = 50;        // 25-50 % exists (shipping, special dividends); above 50 % every seen case was a unit/currency error
const PO_MAX_PCT = 100000;    // unit errors only (BANPU.BK 2,788,100); high real ratios (SLG 15375) stay, findash caps ranking at 100
// Floor, not ceiling: one year of expected profit at two thirds of the market cap and more. On 30.10.2026 each of the 14 of 21 rows
// below it with a second-source value was wrong by a factor 2.4 to 561 (ENIC 0.02 vs 11.01); the lowest second-source value is 1.58 (DEC).
// The floor is not clean: BHC read a true 1.37 on 14.10.2026 and would have been withheld.
const FPE_MIN = 1.5;
const EV_FACTOR_MIN = Math.E; // with EV_MARGIN 1.0 a factor inside 1/e..e can never win the balance comparison
const EV_MARGIN = 1.0;        // one reading must beat the other by a factor e (ln distance 1.0)
const EV_IMPLAUSIBLE_LN = 1.5; // EV is mcap + debt - cash by definition; beyond a factor e^1.5 it is impossible
const EV_UNPROVABLE = 'EV/Sales wird nicht gezeigt, weil die Firma in einer anderen Währung berichtet, als ihre Aktie gehandelt wird, und Angaben zum Nachprüfen fehlen (Börsenwert, Schulden oder Kasse).';
// 25.12.2026: on the New Zealand line of a firm that reports in Australian dollars the vendor's trailing revenue is 1.753 times that of the
// Australian line (VNT, EBO, ANZ, WBC, the same factor on all four), so P/S reads 1.753 times too low and EV/Sales
// 1.40 to 1.64 times. Why the vendor does this is not known.
const SALES_NZD = 'P/S und EV/Sales werden nicht gezeigt, weil Yahoo den Umsatz der letzten zwölf Monate bei dieser neuseeländischen Notierung so angibt, dass er nicht zum letzten Geschäftsjahr passt oder sich nicht damit vergleichen lässt. Die Firma berichtet in australischen Dollar.';
const NZD_MAX_TTM_YEAR = 1.3; // the four lines read 1.44 to 1.71, their Australian lines 0.82 to 0.98
/**
 * The trailing revenue of a New Zealand line with Australian reporting currency is not near the last fiscal year (or cannot be compared).
 * Ends by itself once the vendor's figure fits.
 * @param {object} snapshot Prepared snapshot, all amounts in USD.
 * @returns {boolean} True when the ratios on the trailing revenue must stay empty.
 */
function salesWrongNzd(snapshot) {
  if (snapshot.meta?.tradingCurrencyOriginal !== 'NZD' || snapshot.meta?.reportingCurrencyOriginal !== 'AUD') return false;
  const year = snapshot.annual?.annualRev?.[0], base = finite(year) ? year : year?.value, ttm = metricVal(snapshot, 'revenueTTM');
  return !(ttm > 0 && base > 0 && ttm / base <= NZD_MAX_TTM_YEAR);
}
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const snapshotFiles = dir => fs.readdirSync(dir).filter(f => f.endsWith('.json') && !isMetadataSnapshot(f)).sort();

/**
 * Calculate three-year revenue CAGR without compacting missing annual slots.
 * @param {object} snapshot Canonical snapshot, newest annual values first.
 * @returns {number|null} Percentage CAGR, or null without two positive endpoints.
 */
function growth3(snapshot) {
  const revenue = norm(snapshot, 'annualRev');
  const ends = annualPeriodEnds(snapshot, 'annualRev');
  // Period gate (30.10.2026): the ends must lie three years apart, within a month. A calendar-year difference passed
  // Daifuku's 31.12.2025 against 31.03.2022 (3.75 years); a missing end proves no span at all.
  const days = _tagesnummer(ends[0]) - _tagesnummer(ends[3]);
  if (!ends[0] || !ends[3] || Math.abs(days - 3 * 365) > 30) return null;
  if (staleReason('year', ends[0])) return null; // P286: same limit as the shown annual figure
  return revenue[0] > 0 && revenue[3] > 0 ? round((Math.cbrt(revenue[0] / revenue[3]) - 1) * 100) : null;
}

/**
 * The period behind the figures of a row, only in a run on official figures: zb the end of the twelve months of TWELVE_MONTHS, g3b the end
 * of the newest year in the three-year growth, dyb the end of the twelve months of dividends. Called last, when every hold has acted.
 */
function periodsOf(row, snapshot) {
  if (!officialOnly()) return {};
  const shown = (k) => row[k] !== null && row[k] !== undefined, day = (d) => (typeof d === 'string' ? d.slice(0, 10) : null);
  return { zb: TWELVE_MONTHS.some(shown) || row.peSt === 'verlust' ? day(snapshot.meta?.mostRecentQuarter) : null, g3b: shown('g3') ? day(annualPeriodEnds(snapshot, 'annualRev')[0]) : null,
    dyb: shown('dy') ? day(snapshot.metrics?.dividendYield?.periodEnd) : null };
}

/**
 * The checked row that refutes the three-year growth of a listing (lib/refuted-figures.js, 28.12.2026), or null.
 * @param {object} snapshot Canonical snapshot, newest annual values first.
 * @returns {object|null}
 */
function growth3Refuted(snapshot) {
  const revenue = norm(snapshot, 'annualRev'), ends = annualPeriodEnds(snapshot, 'annualRev'), year = i => ({ end: ends[i], revenue: revenue[i] });
  return refutedGrowth(snapshot.meta?.ticker, year(0), year(3));
}

const DY_UNNAMED = 'Dividendenrendite wird nicht gezeigt, weil Yahoo für diese Aktie keine nennt. Ob die Firma eine Dividende zahlt, ist damit offen.';
function dividend(snapshot) {
  const value = metricVal(snapshot, 'dividendYield');
  const status = snapshot.metrics?.dividendStatus?.value;
  // A yield held by the hand table says nothing about whether the firm pays (23.12.2026).
  if (snapshot.metrics?.dividendYield?.financialMissing) return { dy: null, dySt: 'unbekannt' };
  if (finite(value) && value > 0 && (status == null || status === 'zahlt')) {
    return value > DY_MAX_PCT ? { dy: null, dySt: 'unbekannt', implausible: true } : { dy: round(value), dySt: 'zahlt' };
  }
  // 25.12.2026: `keine` only means that Yahoo's answer has no yield field, and that proves no missing dividend: 261 of the 330
  // listings shown as non-payers on 24.12.2026 had paid since June 2025. Many non-payers (AMZN, NFLX) come with a yield of 0 and read `unbekannt` as well.
  return { dy: null, dySt: 'unbekannt', unnamed: status === 'keine' && value == null };
}

function mixedCurrency(meta) {
  const reporting = text(meta.reportingCurrencyOriginal || meta.reportingCurrency);
  const trading = text(meta.tradingCurrencyOriginal || meta.tradingCurrency);
  // Deliberately stricter than PIT mischVal: an FX factor does not verify ADR EPS.
  return Boolean(reporting && trading && reporting !== trading);
}

/**
 * Detect an EV/S that Yahoo built from an enterprise value in the REPORTING currency while the pull multiplied it
 * by the trading/reporting factor (USD-listed ADR/OTC lines of JPY, CNY, KRW, ARS ... reporters, e.g. KXIAY 292).
 * Evidence: the vendor EV is compared with mcap + debt - cash from the latest annual balance, once as is and once
 * times the pull factor; the better reading wins only by a clear margin (T5). Without balance data the EV/mcap
 * ratio decides when it is implausible as is but plausible divided by the factor.
 * @param {object} snapshot Prepared snapshot.
 * @returns {boolean} True when the EV/S must be withheld.
 */
function evInReportingCurrency(snapshot) {
  const factor = snapshot.meta?.mischVerhaeltnisFaktor, mcap = snapshot.marketCap?.value, ev = metricVal(snapshot, 'enterpriseValue');
  if (!(factor > 0) || !(factor >= EV_FACTOR_MIN || factor <= 1 / EV_FACTOR_MIN) || !(mcap > 0) || !(ev > 0)) return false;
  const debt = norm(snapshot, 'annualBalance', 'totalDebt')[0], cash = norm(snapshot, 'annualBalance', 'totalCash')[0];
  if (finite(debt) && finite(cash)) {
    const check = Math.max(mcap + debt - cash, 0.1 * mcap);
    return Math.abs(Math.log(ev / (check * factor))) < Math.abs(Math.log(ev / check)) - EV_MARGIN;
  }
  const q = ev / mcap;
  return (q < 0.1 || q > 10) && q / factor >= 0.1 && q / factor <= 10;
}

/**
 * Detect an enterprise value that fits no reading (KAJMF EV/mcap 23): with balance data the vendor EV must lie within a
 * factor e^1.5 of mcap + debt - cash, or, for factor < 1 (HCLTECH.NS: balance in INR, EV in USD), of
 * mcap + (debt - cash) * factor. Checked only after evInReportingCurrency did not fire.
 * @param {object} snapshot Prepared snapshot.
 * @returns {boolean} True when the EV/S must be withheld as implausible.
 */
function evImplausible(snapshot) {
  const mcap = snapshot.marketCap?.value, ev = metricVal(snapshot, 'enterpriseValue');
  const debt = norm(snapshot, 'annualBalance', 'totalDebt')[0], cash = norm(snapshot, 'annualBalance', 'totalCash')[0];
  if (!(mcap > 0) || !(ev > 0) || !finite(debt) || !finite(cash)) return false;
  const far = check => Math.abs(Math.log(ev / Math.max(check, 0.1 * mcap))) > EV_IMPLAUSIBLE_LN;
  const factor = snapshot.meta?.mischVerhaeltnisFaktor;
  // ponytail: with factor >= 1 a check3 fit can be USD mcap plus reporting-currency net debt (KAJMF); real fix is EV scaling in pull-yahoo.js.
  return far(mcap + debt - cash) && !(factor > 0 && factor < 1 && !far(mcap + (debt - cash) * factor));
}

/**
 * 18.11.2026 (lib/fcf-ttm.js): period end (fp) of a shown FCF margin and, when it comes from SEC
 * filings, fq = 's' (absent fq with fp present = Yahoo's twelve-month row); compact on purpose, the
 * feed has a byte budget. Nothing when no margin is shown. The replaced value is not exported here (it would become a
 * filterable number); its four-week comparison is on the Rule-of-40 board.
 * @param {object} snapshot snapshot after scripts/fcf-ttm-overlay.js apply.
 * @returns {{fp: (string|null), fq: (string|null)}}
 */
function fcfLabel(snapshot) {
  const m = snapshot.metrics && snapshot.metrics.fcfMarginTTM;
  if (usableFcf(snapshot) === null || !m || typeof m.periodEnd !== 'string') return { fp: null, fq: null };
  return { fp: m.periodEnd, fq: m.source === 'sec-ttm' ? 's' : null };
}

/**
 * Why a company has no FCF margin at all (no twelve-month figure), as a filter reason code, or null.
 * @param {object} snapshot snapshot after the overlay.
 * @returns {string|null}
 */
function fcfLeerGrund(snapshot) {
  const reason = snapshot.meta && snapshot.meta.fcfMarginTTMReason;
  if (snapshot.metrics && snapshot.metrics.fcfMarginTTM || typeof reason !== 'string' || !reason) return null;
  if (snapshot.meta.fcfMarginTTMSuppressed || /invalid|over-200|negative/.test(reason)) return 'fcf-unplausibel';
  if (/stale/.test(reason)) return 'fcf-alt';
  return 'fcf-leer';
}

function usableFcf(snapshot) {
  const margin = metricVal(snapshot, 'fcfMarginTTM');
  return !snapshot.meta?.fcfMarginTTMSuppressed
    && margin <= r40.MAX_FCF_MARGIN_PCT
    && fcfMarginValid(margin, norm(snapshot, 'annualFCF'), norm(snapshot, 'annualOCF')) ? margin : null;
}

/**
 * Sales multiples are shown only when positive and computed on positive revenue (T2).
 * Yahoo divides market cap and EV by trailing revenue. Holding companies that book fair-value losses
 * as revenue (Kinnevik, Exor, Reinet) get a negative divisor: P/S turns negative and EV/S takes the
 * wrong sign (positive when EV is negative too). A non-positive EV/S on positive revenue means EV <= 0.
 * @param {object} snapshot Prepared snapshot.
 * @param {boolean} withheld Currency verdict that already withholds both ratios.
 * @returns {{ps: number|null, evs: number|null, reason: string|null}} Shown values and the presence reason.
 */
function salesMultiples(snapshot, withheld) {
  const ps = mischVal(snapshot.metrics?.priceSales, withheld), evs = mischVal(snapshot.metrics?.enterpriseToRevenue, withheld);
  if (ps === null && evs === null) return { ps: null, evs: null, reason: null };
  const revenue = metricVal(snapshot, 'revenueTTM');
  // ponytail: revenue exactly 0 is treated as a placeholder (T2), only a negative divisor proves the sign.
  if ((revenue !== null && revenue < 0) || (ps !== null && ps <= 0)) return { ps: null, evs: null, reason: 'umsatz-negativ' };
  if (salesWrongNzd(snapshot)) return { ps: null, evs: null, reason: SALES_NZD };
  return { ps: round(ps), evs: evs !== null && evs > 0 ? round(evs) : null, reason: evs !== null && evs <= 0 ? 'ev-negativ' : null };
}

function usableRule40(snapshot, generatedAt) {
  const growth = revGrowthLevel(snapshot), margin = usableFcf(snapshot);
  if (!finite(growth) || margin === null || r40.datenSuspekt(snapshot)
      || r40.SEKTOR_AUSSCHLUSS.includes(snapshot.meta?.sector)) return false;
  if (r40.r40SchattenTor({ value: margin, grund: 'ok' }, growth, snapshot) !== 'ok') return false;
  const quarter = r40.basisQuartal(snapshot), revenue = metricVal(snapshot, 'revenueTTM');
  if (quarter !== null && finite(revenue) && revenue > 0
      && quarter < r40.MIN_BASE_QUARTER_SHARE * revenue / 4) return false;
  const year = r40.basisJahr(snapshot);
  if (year && year.basis < r40.MIN_BASE_YEAR_SHARE * year.aktuell) return false;
  const end = r40.neuestesQuartalsEnde(snapshot);
  return end !== null && (Date.parse(generatedAt) - end) / 86400000 <= r40.MAX_FISCAL_AGE_DAYS;
}

// Field defaults a withheld price value leaves behind, so peSt and dySt stay consistent with their empty value.
const FROZEN_STATUS = { pe: ['peSt', 'unbekannt'], dy: ['dySt', 'unbekannt'] };

/**
 * Withhold every shown value that rests on a frozen OTC close (lib/frozen-close.js), in place, with one German reason.
 * Whichever price-based fields the row still shows are withheld, with or without a market cap (38 frozen OTC rows on
 * 21.11.2026 had no market cap but showed d52, dy or P/E on the frozen price); a row that shows none gets no reason.
 * @param {object} row Row before its null fields are dropped.
 * @param {{since: string, days: number}|undefined} run Frozen run of the ticker.
 * @returns {void}
 */
function withholdFrozen(row, run) {
  if (!run) return;
  const fields = Object.keys(FROZEN_LABELS).filter(key => row[key] !== null && row[key] !== undefined);
  if (!fields.length) return;
  for (const key of fields) {
    row[key] = null;
    if (FROZEN_STATUS[key]) row[FROZEN_STATUS[key][0]] = FROZEN_STATUS[key][1];
  }
  row.aus.push(frozenReason(fields, run));
}

// Listings whose vendor figures belong to another company (Corteva before the separation, 22.12.2026): the hand table marks the hold.
const FOREIGN_FIGURES = new Set(knownCases.quarantines.filter(q => q.foreignFigures === true).map(q => q.ticker));
const FOREIGN_LABELS = { ps: 'P/S', evs: 'EV/Sales', pe: 'P/E', fpe: 'Forward P/E', dy: 'Dividendenrendite', d52: 'Abstand zum 52-Wochen-Hoch', ath: 'Abstand zum Allzeithoch',
  po: 'Ausschüttungsquote', roe: 'Eigenkapitalrendite', gm: 'Bruttomarge', fcf: 'Free-Cash-Flow-Marge' };
/**
 * Withhold every shown ratio built on another company's figures, in place, with one German reason. Which field the
 * vendor already moved to the new firm is not known: trailing figures are the former group's, forward earnings look new, the high
 * is new at home and old on the European lines (2X0.DE -90.7 % against -47.1 %, 19.12.2026). Price and market cap stay.
 * The held statements already emptied the growth, so the reason always names it, also when no ratio was left (1CTVA.MI).
 * @param {object} row Row before its null fields are dropped.
 * @returns {void}
 */
function withholdForeign(row) {
  if (!FOREIGN_FIGURES.has(row.t)) return;
  const shown = ['Umsatzwachstum', ...Object.keys(FOREIGN_LABELS).filter(key => row[key] !== null && row[key] !== undefined).map(key => FOREIGN_LABELS[key])];
  for (const key of [...Object.keys(FOREIGN_LABELS), 'fp', 'fq', 'g', 'g3', 'r40']) row[key] = null;
  Object.assign(row, { peSt: row.peSt === 'waehrung' ? 'waehrung' : 'unbekannt', dySt: 'unbekannt' });
  row.aus.push(notShown(shown) + ', weil nicht geprüft ist, ob die Zahlen schon zur Firma nach der Aufspaltung gehören.');
}
const notShown = shown => (shown.length > 1 ? shown.slice(0, -1).join(', ') + ' und ' + shown.at(-1) + ' werden' : shown[0] + ' wird') + ' nicht gezeigt';

// Firms that withdrew their statements (8-K item 4.02; HUBG, DRVN, GSHD, 22.12.2026): the hand table marks the hold.
const WITHDRAWN_FIGURES = new Set(knownCases.quarantines.filter(q => q.withdrawnFigures === true).map(q => q.ticker));
const WITHDRAWN_LABELS = { ps: 'P/S', evs: 'EV/Sales', pe: 'P/E', po: 'Ausschüttungsquote', roe: 'Eigenkapitalrendite', gm: 'Bruttomarge', fcf: 'Free-Cash-Flow-Marge' };
/**
 * Withhold every ratio built on withdrawn statements, in place, with one German reason. Price, market cap, distance to a high,
 * dividend yield do not rest on them; forward P/E rests on analysts' estimates. These stay.
 * @param {object} row Row before its null fields are dropped.
 * @returns {void}
 */
function withholdWithdrawn(row) {
  if (!WITHDRAWN_FIGURES.has(row.t)) return;
  const shown = ['Umsatzwachstum', ...Object.keys(WITHDRAWN_LABELS).filter(key => row[key] !== null && row[key] !== undefined).map(key => WITHDRAWN_LABELS[key])];
  for (const key of [...Object.keys(WITHDRAWN_LABELS), 'fp', 'fq', 'g', 'g3', 'r40']) row[key] = null;
  if (row.peSt !== 'waehrung') row.peSt = 'unbekannt';
  row.aus.push(notShown(shown) + ', weil die Zahlen auf Abschlüssen beruhen, die die Firma zurückgezogen hat.');
}

/**
 * Join every supplied snapshot with detached official board and exclusion records.
 * @param {object} input Prepared snapshots, board map, exclusion map, ATH entries, frozen OTC closes, tickers with a contradicted 52-week high, split reasons of rows without a rate and generation.
 * @returns {object} Compact v1 envelope; no score, input or board is mutated.
 */
function buildUniverse({ snapshots, boards = new Map(), excluded = new Map(), noGrowth = new Set(), athEntries = {}, frozenCloses = new Map(), contradictedHighs = new Set(), splitGapsOf = new Map(), generatedAt }) {
  if (!text(generatedAt) || !finite(Date.parse(generatedAt))) throw new Error('Invalid generation');
  const eligible = new Set(snapshots.filter(s => usableRule40(s, generatedAt)));
  const bounds = eligible.size >= r40.MIN_WINSOR_SAMPLE
    ? winsorTailBounds([...eligible].map(s => revGrowthLevel(s))) : null;
  // axes clamps fractional growth; the Rule40 writer learns percentage bounds.
  const growthBounds = bounds?.map(value => value / 100);
  let marketCapDropped = 0;
  const rows = snapshots.map(snapshot => {
    const meta = snapshot.meta || {}, ticker = text(meta.ticker);
    if (!ticker) throw new Error('Snapshot without ticker');
    const official = boards.get(ticker), board = official?.row;
    if (board && (correctedBelowFloor(snapshot) || (meta.marketCapReason && !finite(snapshot.marketCap?.value)))) {
      marketCapDropped++;
      console.error('::error::' + ticker + ': Filterzeile verworfen. ' + (meta.marketCapReason || 'Belegter Börsenwert liegt unter der Mindestgröße.'));
      return null;
    }
    const geo = normalizeCountry(meta), mixed = mixedCurrency(meta);
    const aus = [...new Set(excluded.get(ticker) || [])];
    if (!board && !aus.length) {
      const routing = route(snapshot);
      if (routing.action === 'route') throw new Error('Missing board/exclusion record for ' + ticker);
      aus.push(routing.reason || routing.action);
    }
    if (meta.marketCapReason && (!board || !finite(snapshot.marketCap?.value))) aus.push(meta.marketCapReason);
    if (!aus.includes(NO_OFFICIAL) && r40.datenSuspekt(snapshot)) aus.push('data-suspect');
    // P290: a marked row with a rank stays visible only while the listing it points at holds none in this feed (fallback, home
    // listing older), since nothing replaces it then. With an open home both rows keep their rank (AERO, AERO.MX).
    if (board?.dupIssuer && (!Number.isInteger(board.rank) || Number.isInteger(boards.get(board.dupIssuer.of)?.row?.rank))) aus.push('dup-issuer');
    if (mixed) aus.push('mischwaehrung');
    const fcfGrund = fcfLeerGrund(snapshot); // 18.11.2026: why the FCF margin is empty
    if (fcfGrund) aus.push(fcfGrund);
    if (board?.rankGrund) aus.push(board.rankGrund);
    const salesMixed = mischVerhaeltnisUnkorrigiert(meta);
    const ratio = (name, withheld) => mischVal(snapshot.metrics?.[name], withheld);
    const sales = salesMultiples(snapshot, salesMixed);
    if (sales.reason) aus.push(sales.reason);
    const evsCurrency = sales.evs !== null && evInReportingCurrency(snapshot);
    if (evsCurrency) aus.push('evs-waehrung');
    // 25.12.2026 (lib/ev-proof.js): two close currencies, where the pull tests no reading: confirmed by the firm's own figures or empty.
    const evsProof = !officialOnly() && sales.evs !== null && !evsCurrency && evUntested(snapshot) ? evProof(snapshot) : null;
    const evsBad = sales.evs !== null && !evsCurrency && (evsProof === 'off' || evImpossible(snapshot) || (evsProof === null && evImplausible(snapshot)));
    if (evsBad) aus.push('evs-implausible');
    if (evsProof === 'open' && !evsBad) aus.push(EV_UNPROVABLE);
    // The pull found no reading that fits the definition and left the ratio empty: the field keeps its reason.
    if (meta.evCurrencyReading === 'withheld') aus.push('evs-waehrung');
    // 29.12.2026 (lib/split-basis.js): after a split of the hand table a figure per old share stays empty with its reason.
    const splitGaps = splitGapsOf.get(ticker) ?? splitBasisGaps(snapshot);
    if (splitGaps.sales && sales.ps === null && sales.evs === null && !sales.reason) aus.push(splitGaps.sales);
    const perShare = (key, value) => {
      if (value === null || value === undefined || !splitGaps[key]) return value;
      aus.push(splitGaps[key]);
      return null;
    };
    const trailing = ratio('pe', mixed);
    const pe = perShare('pe', finite(trailing) && trailing > 0 ? round(trailing) : null);
    // 23.12.2026: a metric hold whose table reason is written as a field sentence explains the empty cell with it.
    const explained = key => {
      const held = snapshot.metrics?.[key]?.financialMissing;
      return held?.reasonCode === 'metric-held' && / (wird|werden) nicht gezeigt, weil /.test(held.reason) ? held.reason : null;
    };
    for (const key of Object.keys(snapshot.metrics || {})) if (explained(key)) aus.push(explained(key));
    // 21.12.2026: a P/E the known-cases table withholds stays empty with its reason, like fpe-implausible. The code would hide the sentence.
    if (snapshot.metrics?.pe?.financialMissing?.reasonCode === 'metric-held' && !explained('pe')) aus.push('pe-implausible');
    // Same rule as pe: a zero or negative forward P/E is a forecast loss, not the cheapest stock; it stays missing.
    const forward = ratio('forwardPE', mixed);
    const fpe = perShare('fpe', finite(forward) && forward > 0 ? round(forward) : null);
    const fpeBad = fpe !== null && fpe < FPE_MIN;
    if (fpeBad) aus.push('fpe-implausible');
    const netIncome = norm(snapshot, 'annualNetIncome')[0];
    const high = metricVal(snapshot, 'fiftyTwoWeekHigh'), price = snapshot.price?.regularMarketPrice;
    const highRatio = perShare('d52', finite(price) && price > 0 && finite(high) && high > 0 ? price / high : null);
    const highImplausible = highRatio !== null && (highRatio > 1.20 || highRatio < 0.05);
    if (highImplausible) aus.push('d52-implausible');
    const ath = storeHeld(ticker, 'ath') ? null : board?.ath ?? displayFor(athEntries[ticker]);
    // 24.12.2026: a high held as needsReseed says so; a storeFields hold brings its own sentence, also without a held metric (25.12.2026).
    if (storeHeld(ticker, 'ath')) aus.push(reviewHold(ticker).reason);
    else if (!ath && athEntries[ticker]?.needsReseed) aus.push(ATH_RESEED);
    const metricDates = Object.values(snapshot.metrics || {}).map(m => m?.asOf);
    const dates = [meta.fundamentalsAsOf || meta.asOf, ...metricDates, ath?.lastDate]
      .filter(d => typeof d === 'string' && finite(Date.parse(d))).sort((a, b) => Date.parse(a) - Date.parse(b));
    const { implausible: dyBad, unnamed: dyUnnamed, ...div } = dividend(snapshot), payout = metricVal(snapshot, 'payoutRatio');
    const grossMargin = metricVal(snapshot, 'grossMargin');
    const gmBad = finite(grossMargin) && Math.abs(round(grossMargin)) > GM_MAX_ABS_PCT;
    // Only a negative payout or a unit error is withheld; the vendor yield, not the payout, is the broken field (000059.SZ).
    const poBad = finite(payout) && (payout > PO_MAX_PCT || payout < 0);
    // Stale-price hold: P/E, forward P/E, dividend yield and the distance to the 52-week high are Yahoo values on the same
    // old quote message as the withheld market cap, so none is shown while the hold lasts, each with its own hint. The
    // distance to the all-time high rests on the project's own daily closes and stays while its newest close is current.
    // A held stale quote also counts on a side line the class sum emptied (#113); a hand-table hold keeps its old behaviour,
    // because its stalePriceHold is never cleared while its market cap stays empty.
    const kursAlt = snapshot.marketCap?.source === STALE_PRICE_SOURCE || (snapshot.marketCap?.source === 'class-sum' && !!meta.stalePriceHold && !finite(snapshot.marketCap?.value));
    // Short on purpose: about 2,100 such hints on 03.11. sit in a file with a 6 MB ceiling (5.6 MB before them).
    const meldung = sourceText(meta.stalePriceHold?.priceDay ? `die Kursmeldung von Yahoo vom ${meta.stalePriceHold.priceDay.split('-').reverse().join('.')}` : 'die Kursmeldung von Yahoo');
    const zeige = (label, value) => {
      if (!kursAlt || value === null || value === undefined) return value;
      aus.push(`${label} wird nicht gezeigt, ${meldung} ist zu alt.`);
      return null;
    };
    const athAlt = kursAlt && ath && !(priceAge({ marketCap: { value: 1, regularMarketTime: ath.lastDate } })?.age <= STALE_PRICE_WEEKDAYS);
    if (athAlt && finite(ath.distancePct)) aus.push(`Abstand zum Allzeithoch wird nicht gezeigt, weil der letzte eigene Tageskurs vom ${String(ath.lastDate).slice(0, 10).split('-').reverse().join('.')} älter als ${STALE_PRICE_WEEKDAYS} Wochentage ist.`);
    // The payout placeholder rule reads the vendor's own yield status, not the hidden one: a 0 payout of a paying firm stays missing (T2).
    const zahlt = div.dySt === 'zahlt';
    if (div.dy !== null && perShare('dy', div.dy) === null) Object.assign(div, { dy: null, dySt: 'unbekannt' });
    if (kursAlt && div.dy !== null && zeige('Dividendenrendite', div.dy) === null) Object.assign(div, { dy: null, dySt: 'unbekannt' });
    if (gmBad) aus.push('gm-implausible');
    if (dyBad) aus.push('dy-implausible');
    if (dyUnnamed) aus.push(DY_UNNAMED);
    if (poBad) aus.push('po-implausible');
    // Stufe 4 (22.11.2026, lib/stale-period.js): compact label `np` when the shown growth or FCF period is older than a newer
    // published one. Growth period: the board row's label, or the leg of exactly the snapshot growth shown off board.
    const g = board ? round(board.revGrowthYoYPct) : meta.financialDataIssue ? null : round(revGrowthLevel(snapshot));
    const fcfShown = fcfLabel(snapshot);
    // G2, PR #72 review: a quarantined packet has no comparable year and its reason says so (PRN.L -8.86, 402340.KS +967); no growth from it.
    const g3Read = meta.financialDataIssue ? null : growth3(snapshot);
    // 28.12.2026: the filings prove that one of the two years holds a business (or a definition) the other does not: empty, with that one sentence.
    const g3Row = g3Read === null ? null : growth3Refuted(snapshot), g3 = g3Row ? null : g3Read;
    if (g3Row) aus.push(g3Row.reason);
    // 26.12.2026: an end year the hand table emptied leaves three-year growth empty. Its reason is added only when it speaks of that growth:
    // the other annual holds explain a one-year growth or a missing revenue and would mislead here.
    // 28.12.2026: a listing whose years change scope (scopeBreak rows) gets its one sentence there, whichever years the vendor sends.
    const scope = g3 === null && !g3Row && !meta.financialDataIssue ? scopeBreakReason(snapshot) : null;
    if (scope) aus.push(scope);
    else if (g3 === null && !g3Row && !meta.financialDataIssue) for (const i of [0, 3]) {
      const cell = snapshot.annual?.annualRev?.[i], reason = cell?.value === null ? (cell.financialMissing || cell.financialCorrection)?.reason : null;
      if (reason && /Dreijahreswachstum|wachstum über drei Jahre/i.test(reason)) aus.push(reason);
    }
    const row = {
      t: ticker, n: text(board?.name ?? meta.name), b: official?.branch ?? null,
      sc: finite(board?.score) ? board.score : null, rk: finite(board?.rank) ? board.rank : null,
      c: text(board?.country ?? geo.country), rg: text(board?.region ?? geo.region), s: text(board?.sector ?? meta.sector),
      mc: meta.marketCapReason || marketCapCases[ticker] ? (finite(snapshot.marketCap?.value) ? round(snapshot.marketCap.value) : null) : board ? (finite(board.marketCap) ? board.marketCap : null)
        : (beurteileWaehrungsbeleg(meta).ok ? round(snapshot.marketCap?.value) : null),
      // No proven growth, no growth over three years either: the same revenue rows stand behind both (official figures only).
      g, g3: noGrowth.has(ticker) ? null : g3,
      ps: sales.ps, evs: evsCurrency || evsBad || evsProof === 'open' ? null : sales.evs,
      ...(peShown => ({ pe: peShown, peSt: mixed ? 'waehrung' : peShown !== null ? 'vorhanden' : (officialOnly() ? snapshot.metrics?.pe?.loss === true : finite(netIncome) && netIncome < 0 && !explained('pe')) ? 'verlust' : 'unbekannt' }))(zeige('P/E', pe)),
      fpe: zeige('Forward P/E', fpeBad ? null : fpe),
      ...div, po: poBad || (payout === 0 && (zahlt || dyBad)) ? null : round(payout), roe: round(metricVal(snapshot, 'returnOnEquity')),
      fcf: round(usableFcf(snapshot)), ...fcfShown,
      // The prior gate prevents ruleOfX from silently falling back to growth alone.
      r40: eligible.has(snapshot) ? round(ruleOfX(snapshot, 1, true, growthBounds)) : null,
      gm: grossMargin === 0 || gmBad ? null : round(grossMargin),
      // A price above the high is cut to 0 here; the 0 is withheld below when the high is the older of the two; implausible scale differences stay missing.
      d52: zeige('Abstand zum 52-Wochen-Hoch', highRatio !== null && !highImplausible ? round(Math.min(0, (highRatio - 1) * 100)) : null),
      ath: athAlt ? null : round(ath?.distancePct), asOf: dates.length ? new Date(dates[0]).toISOString().slice(0, 10) : null,
      aus: [...new Set(aus)],
    };
    // Read the snapshot even when the board has already withheld this growth.
    const growthHold = shownGrowthHold(snapshot);
    if (growthHold && !meta.financialDataIssue && (g != null || board?.revGrowthReason === growthHold.reason || board?.revGrowthReason === growthHold.reasonWithR40)) {
      // Rule of 40 adds this growth, so it goes with it.
      const reason = row.r40 != null ? growthHold.reasonWithR40 : growthHold.reason;
      row.aus = [...new Set([...row.aus.filter(r => r !== growthHold.reason && r !== growthHold.reasonWithR40), reason])];
      row.g = null; row.r40 = null;
    }
    withholdForeign(row);
    withholdWithdrawn(row);
    withholdFrozen(row, frozenCloses.get(ticker));
    // 28.12.2026 (lib/high52-check.js): no distance to a stored high the own closes contradict, until PR #264 takes the high daily.
    if (row.d52 !== null && row.d52 !== undefined && contradictedHighs.has(ticker)) {
      row.d52 = null;
      row.aus.push(HIGH_CONTRADICTED);
    }
    // 30.12.2026: a price at or above an older high proves no 0 %, only that the high is out of date.
    if (row.d52 === 0 && highOlderThanPrice(snapshot)) {
      row.d52 = null;
      row.aus.push(HIGH_OLDER);
    }
    // The np label is set after the holds, so it never names a growth or FCF period whose value the row no longer shows.
    // Date bound: the run's data day (RUN_DATE_UTC), the same as the board writers.
    row.np = compactNewerPeriod(newerPeriodLabel(newerPeriodFacts(snapshot, dataDay(), nextReportOf(ticker)), {
      revGrowth: row.g === null || row.g === undefined ? null : board ? board.revGrowthPeriodEnd : revGrowthLeg(snapshot).periodEnd,
      fcfMargin: row.fp ?? null }));
    Object.assign(row, periodsOf(row, snapshot));
    // Mark "EV/Sales confirmed" for rows with two currencies, after the holds, by today's figures only (a reading accepted at the pull can have
    // drifted: TONPF, ZSICY, MAAS). Absent never means wrong on a one-currency row.
    // Switch EVS_MARK (daily-pull.yml): findash shows an alert above the filter for a field it does not know, so the mark waits for findash#302.
    // An official ratio needs no such check: its enterprise value is computed from the company's reports.
    row.evsSt = process.env.EVS_MARK === '1' && mixed && row.evs !== null && row.evs !== undefined && (officialOnly() || evProof(snapshot) === 'fits') ? 'geprueft' : null;
    return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined));
  }).filter(Boolean).sort((a, b) => a.t.localeCompare(b.t, 'en'));
  return { schema: SCHEMA, ...fileMark(), generated_at: generatedAt, snapshotCount: snapshots.length, ...(marketCapDropped ? { marketCapDropped } : {}), rows };
}

/**
 * Check both directions of value/status invariants and the uncompressed size budget.
 * @param {object} feed Parsed filter universe.
 * @param {number} bytes Exact UTF-8 file size, including whitespace.
 * @returns {string[]} Contract breaches; an empty array means valid.
 */
function validateUniverse(feed, bytes) {
  const errors = [], seen = new Set();
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > MAX_BYTES) errors.push('Size must be between 1 and ' + MAX_BYTES + ' bytes');
  if (feed?.schema !== SCHEMA || !text(feed?.generated_at) || !finite(Date.parse(feed.generated_at))) errors.push('Invalid envelope');
  if (!Array.isArray(feed?.rows)) return errors.concat('Missing rows');
  const dropped = feed.marketCapDropped ?? 0;
  if (!Number.isInteger(dropped) || dropped < 0 || !Number.isInteger(feed.snapshotCount) || feed.snapshotCount <= 0 || feed.rows.length + dropped !== feed.snapshotCount) errors.push('Snapshot count mismatch');
  for (const row of feed.rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) { errors.push('Invalid row'); continue; }
    const where = text(row.t) || '?';
    if (Object.keys(row).some(k => !ROW_KEYS.includes(k)) || Object.values(row).some(v => v === null)) errors.push(where + ': row shape');
    if (!text(row.t) || seen.has(row.t)) errors.push(where + ': missing/duplicate ticker');
    seen.add(row.t);
    for (const key of NUMBER_KEYS) if (Object.hasOwn(row, key) && !finite(row[key])) errors.push(where + ': ' + key + ' not finite');
    for (const key of STRING_KEYS) if (Object.hasOwn(row, key) && !text(row[key])) errors.push(where + ': ' + key + ' not string');
    if (row.asOf != null && (typeof row.asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.asOf)
        || !finite(Date.parse(row.asOf)) || new Date(row.asOf).toISOString().slice(0, 10) !== row.asOf)) errors.push(where + ': invalid asOf');
    if (row.rk != null && (!Number.isInteger(row.rk) || row.rk < 1)) errors.push(where + ': invalid rank');
    if (!Array.isArray(row.aus) || row.aus.some(a => !text(a)) || new Set(row.aus).size !== row.aus.length) { errors.push(where + ': invalid aus'); continue; }
    if (row.b == null && (row.sc != null || row.rk != null || !row.aus.length)) errors.push(where + ': unscored row lacks reason');
    if (row.b != null && row.sc == null) errors.push(where + ': board without score');
    if (!['vorhanden', 'verlust', 'unbekannt', 'waehrung'].includes(row.peSt)
        || (row.pe != null) !== (row.peSt === 'vorhanden') || (row.pe != null && row.pe <= 0)) errors.push(where + ': inconsistent peSt');
    if (row.fpe != null && row.fpe <= 0) errors.push(where + ': non-positive forward P/E');
    if (row.fpe != null && row.fpe < FPE_MIN) errors.push(where + ': forward P/E below floor');
    if (row.aus.includes('fpe-implausible') && row.fpe != null) errors.push(where + ': inconsistent fpe reason');
    if (row.aus.includes('pe-implausible') && row.pe != null) errors.push(where + ': inconsistent pe reason');
    if (!['zahlt', 'keine', 'unbekannt'].includes(row.dySt)
        || (row.dy != null) !== (row.dySt === 'zahlt') || (row.dy != null && row.dy <= 0)) errors.push(where + ': inconsistent dySt');
    const mixed = row.aus.includes('mischwaehrung');
    if (mixed !== (row.peSt === 'waehrung') || (mixed && ['pe', 'fpe'].some(k => row[k] != null))) errors.push(where + ': currency guard');
    if (row.po === 0 && row.dySt === 'zahlt') errors.push(where + ': placeholder payout');
    if (row.gm === 0) errors.push(where + ': placeholder gross margin');
    if (row.gm != null && Math.abs(row.gm) > GM_MAX_ABS_PCT) errors.push(where + ': gross margin beyond ceiling');
    if (row.aus.includes('gm-implausible') && row.gm != null) errors.push(where + ': inconsistent gm reason');
    if (row.dy != null && row.dy > DY_MAX_PCT) errors.push(where + ': dividend yield beyond ceiling');
    if (row.aus.includes('dy-implausible') && (row.dy != null || row.dySt !== 'unbekannt')) errors.push(where + ': inconsistent dy reason');
    if (row.po != null && (row.po > PO_MAX_PCT || row.po < 0)) errors.push(where + ': payout beyond ceiling');
    if (row.aus.includes('po-implausible') && row.po != null) errors.push(where + ': inconsistent po reason');
    if (row.aus.includes('evs-waehrung') && row.evs != null) errors.push(where + ': inconsistent ev currency reason');
    if (row.aus.includes('evs-implausible') && (row.evs != null || row.aus.includes('evs-waehrung'))) errors.push(where + ': inconsistent ev implausible reason');
    if (row.aus.includes(EV_UNPROVABLE) && row.evs != null) errors.push(where + ': EV/S shown beside its missing proof');
    if (row.evsSt !== undefined && (row.evsSt !== 'geprueft' || row.evs == null || !row.aus.includes('mischwaehrung'))) errors.push(where + ': EV/S mark without its value or on one currency');
    if (['ps', 'evs'].some(k => row[k] != null && row[k] <= 0)) errors.push(where + ': non-positive sales multiple');
    if ((row.aus.includes('umsatz-negativ') || row.aus.includes(SALES_NZD)) && (row.ps != null || row.evs != null)) errors.push(where + ': sales multiple beside the reason that empties it');
    if (row.aus.includes('ev-negativ') && row.evs != null) errors.push(where + ': inconsistent ev reason');
    if (row.d52 != null && (row.d52 < -100 || row.d52 > 0)) errors.push(where + ': invalid d52');
    if (row.aus.includes('d52-implausible') && row.d52 != null) errors.push(where + ': inconsistent d52 reason');
    if ((row.aus.includes(HIGH_CONTRADICTED) || row.aus.includes(HIGH_OLDER)) && row.d52 != null) errors.push(where + ': d52 beside a contradicted 52-week high');
    if (row.aus.some(a => row[splitGapKey(a)] != null)) errors.push(where + ': figure per old share beside its split reason');
    // A stale-price hold empties every value that rests on the same Yahoo quote message.
    if (row.aus.some(a => a.endsWith(STALE_PRICE_RETURN)) && ['pe', 'fpe', 'dy', 'd52'].some(k => row[k] != null)) errors.push(where + ': price-dependent value beside a stale quote hold');
    if (row.fcf != null && row.fcf > r40.MAX_FCF_MARGIN_PCT) errors.push(where + ': invalid fcf');
    if (row.r40 != null && (row.g == null || row.fcf == null)) errors.push(where + ': incomplete rule of 40');
    // S11 Stufe 4: a frozen-close reason names exactly fields the row no longer carries.
    if (row.aus.some(a => frozenFields(a).some(k => row[k] != null))) errors.push(where + ': price value beside a frozen-close hold');
    if (['zb', 'g3b', 'dyb'].some(k => row[k] != null && !/^\d{4}-\d{2}-\d{2}$/.test(row[k]))) errors.push(where + ': invalid period end');
    const np = row.np == null ? null : decodeNewerPeriod(row.np);
    if (row.np != null && (!np || (np.fields.revGrowth && row.g == null) || (np.fields.fcfMargin && row.fp == null))) errors.push(where + ': invalid np');
  }
  return errors;
}

/**
 * Read one generation of boards and snapshots and atomically write the additive file.
 * @param {object} options Snapshot/v1 directories, optional ATH file and scoring watchlist.
 * @returns {object} Written feed and its exact byte size.
 */
function build({ snapshotsDir, v1Dir, athFile = path.join(ROOT, 'external-data', 'ath-state.json'), watchlistFile = path.join(ROOT, 'watchlist.json'), pricesDir = path.join(ROOT, 'prices'), highPricesDir = pricesDir, namesDir = null }) {
  const index = readJson(path.join(v1Dir, 'index.json'));
  if (index.schema !== SCHEMA || !Array.isArray(index.branches) || !index.branches.length) throw new Error('Invalid board index');
  const boards = new Map(), excluded = new Map(), noGrowth = new Set();
  for (const branch of index.branches) {
    if (!/^[a-z0-9-]+$/.test(branch)) throw new Error('Invalid board path');
    const file = readJson(path.join(v1Dir, 'full', branch + '.json'));
    if (file.schema !== SCHEMA || file.generated_at?.slice(0, 10) !== index.generated_at?.slice(0, 10)) throw new Error('Mixed board generation');
    for (const track of ['profitable', 'unprofitable']) {
      if (!Array.isArray(file[track])) throw new Error('Missing board track');
      for (const row of file[track]) {
        if (boards.has(row.ticker)) throw new Error('Duplicate official ticker ' + row.ticker);
        boards.set(row.ticker, { branch, row });
      }
    }
  }
  const exclusionFile = readJson(path.join(v1Dir, 'excluded.json'));
  if (exclusionFile.schema !== SCHEMA || exclusionFile.generated_at?.slice(0, 10) !== index.generated_at?.slice(0, 10) || !Array.isArray(exclusionFile.rows)) throw new Error('Invalid exclusion generation');
  for (const group of exclusionFile.rows) {
    for (const leg of group.beine || []) {
      if (!text(leg.ticker) || !text(leg.reason)) throw new Error('Invalid exclusion leg');
      excluded.set(leg.ticker, [leg.reasonText || leg.reason]); // the German text comes only from a run on official figures
      if (leg.reason === 'no-proven-growth') noGrowth.add(leg.ticker);
    }
  }
  const snapshots = snapshotFiles(snapshotsDir).map(file => prepareSnapshot(readJson(path.join(snapshotsDir, file))));
  const watchlist = loadWatchlist(watchlistFile);
  if (watchlist.error) throw new Error('Invalid scoring watchlist: ' + watchlist.error);
  const { filtered } = filterToAuthorizedUniverse(snapshots, watchlist.stocks);
  if (index.generatedFromSnapshots !== filtered.length || exclusionFile.generatedFromSnapshots !== filtered.length) throw new Error('Snapshot/board population mismatch');
  const active = new Set(filtered.map(s => s.meta?.ticker));
  for (const snapshot of snapshots) {
    const ticker = snapshot.meta?.ticker;
    if (!active.has(ticker) && !boards.has(ticker) && !excluded.has(ticker)) excluded.set(ticker, ['outside-watchlist']);
  }
  const tickers = new Set(snapshots.map(s => s.meta?.ticker));
  for (const ticker of boards.keys()) if (!tickers.has(ticker)) throw new Error('Board ticker absent from snapshots: ' + ticker);
  let athEntries = {};
  try { athEntries = readJson(athFile).entries || {}; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  // Official figures only: every other stored listing stays findable by name and price, without a company figure.
  // The check of the 52-week high needs the exchange rate of the day the high was taken. That field gives a firm's reporting currency away, so
  // the check gets it beside the price and only its verdict, a ticker to withhold, comes back. The split rule needs the rate as well: verdict only.
  const forHighs = [...snapshots], splitGapsOf = new Map();
  if (officialOnly()) {
    if (!namesDir) throw new Error('official figures only: --names-dir with the stored snapshots is missing');
    for (const file of snapshotFiles(namesDir)) {
      const stored = readJson(path.join(namesDir, file)), other = namesOnly(stored, reportFinancial);
      if (!text(other.meta.ticker) || tickers.has(other.meta.ticker)) continue;
      tickers.add(other.meta.ticker); snapshots.push(other); excluded.set(other.meta.ticker, [NO_OFFICIAL]);
      const withRate = { ...other, meta: Object.fromEntries(['ticker', 'reportingCurrency', ...RATE_FIELDS].map(k => [k, stored.meta?.[k]])) }; // price, high and quote time as the row shows them
      forHighs.push(withRate); splitGapsOf.set(other.meta.ticker, splitBasisGaps(withRate));
    }
  }
  const frozenCloses = loadFrozenRuns(pricesDir, snapshots);
  const contradictedHighs = loadContradictedHighs(highPricesDir, forHighs, index.generated_at.slice(0, 10));
  const feed = buildUniverse({ snapshots, boards, excluded, noGrowth, athEntries, frozenCloses, contradictedHighs, splitGapsOf, generatedAt: index.generated_at });
  const bytes = Buffer.byteLength(JSON.stringify(feed));
  const errors = validateUniverse(feed, bytes);
  if (errors.length) throw new Error(errors.slice(0, 10).join('; ') + ' (measured ' + bytes + ' bytes)');
  const target = path.join(v1Dir, 'filter', 'universum.json');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  writeJsonAtomic(target, feed, { indent: 0 });
  return { feed, bytes };
}

/**
 * Run the offline writer or read-only validator with explicit input directories.
 * @param {string[]} argv CLI arguments.
 * @returns {number} Zero on success, one on a source or contract error.
 */
function main(argv) {
  try {
    const options = { snapshotsDir: process.env.FINDASH_SNAPSHOTS_DIR || path.join(ROOT, 'snapshots'), v1Dir: path.join(ROOT, 'outputs', 'findash-export', 'v1'), namesDir: process.env.FINDASH_NAMES_DIR || null };
    // 29.12.2026: the checkout of the scoring job holds the store of the PREVIOUS run. Against its last close every quote that moved more than 2 %
    // silenced lib/high52-check.js (6 listings recognised instead of 21 on that day). Same variable as the card fields (daily-pull.yml, Price store of the current pull).
    // loadFrozenRuns keeps the store of the checkout: with today's, OTC lines whose stored price is weeks old would be shown again (OSUKF, 05.11.).
    if (process.env.FINDASH_PRICES_DIR && !argv.includes('--prices-dir')) options.highPricesDir = process.env.FINDASH_PRICES_DIR;
    const names = { '--names-dir': 'namesDir', '--snapshots': 'snapshotsDir', '--v1-dir': 'v1Dir', '--ath-file': 'athFile', '--prices-dir': 'pricesDir' };
    let check = false;
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === '--check') check = true;
      else if (names[argv[i]] && argv[i + 1] && !argv[i + 1].startsWith('--')) options[names[argv[i]]] = path.resolve(argv[++i]);
      else throw new Error('Unknown/incomplete argument ' + argv[i]);
    }
    if (check) {
      const bytes = fs.readFileSync(path.join(options.v1Dir, 'filter', 'universum.json'));
      const errors = validateUniverse(JSON.parse(bytes.toString('utf8')), bytes.length);
      if (errors.length) throw new Error(errors.slice(0, 10).join('; '));
      console.log('[filter] check OK (' + bytes.length + ' bytes)');
    } else {
      const result = build(options);
      console.log('[filter] ' + result.feed.rows.length + ' snapshots, ' + result.bytes + ' bytes');
    }
    return 0;
  } catch (error) { console.error('[filter] ' + error.message); return 1; }
}

// Codex R22 (04.11.2026): the data day first, before any snapshot is read and outside every catch.
if (require.main === module) { if (!process.argv.includes('--check')) require('../lib/annual-pairs.js').requireDataDay(); process.exitCode = main(process.argv.slice(2)); }
module.exports = { evInReportingCurrency, evImplausible, EV_UNPROVABLE, SALES_NZD, GM_MAX_ABS_PCT, DY_MAX_PCT, PO_MAX_PCT, FPE_MIN, buildUniverse, growth3, salesMultiples, validateUniverse, build, main, ROW_KEYS, NUMBER_KEYS, MAX_BYTES, fcfLabel, fcfLeerGrund, withholdFrozen, growthReason };
