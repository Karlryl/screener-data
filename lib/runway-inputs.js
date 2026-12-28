'use strict';
/**
 * lib/runway-inputs.js: the only place that writes and the only place that reads meta.runwayInputs, the inputs of the
 * SURVIVAL runway and of the lamp "short runway". It judges whether the inputs are usable; the calculation itself (ratio,
 * eight-quarter limit, verdict) is cashRunway() in the sealed src/scoring/snapshot.js.
 *
 * Why a field of its own: between the vendor's answer and the board the statement rows are trimmed, chosen between two
 * answers, joined by date, refilled from the stored packet and converted. Each step can drop the newest report or the
 * trace that an amount was unusable, and an older or incomplete report then looks like the newest one. So the inputs are
 * judged once, on the answer itself, and travel as a whole: a later step keeps the field with its packet or drops it with
 * the packet. The amounts stay in the reporting currency; a runway is a ratio, so no exchange rate enters.
 *
 * With an outflow only: without one the newest cash flow row alone decides, and the packet's rows stay in charge.
 *
 * Shape: { end, currency?, freeCashFlow } without an outflow, plus { cash?, liquidFunds } with one, or { reason }.
 * liquidFunds is the vendor's own line "cash, equivalents and short-term investments", never added up here.
 * Not visible here: what the vendor or its client library leaves out before the answer reaches us
 * (docs/findash-export-v1.md, "Runway inputs").
 */

const DAY_MS = 86400000;
// A statement this much newer is another report. Below it lie only different spellings of one fiscal year end.
const NEWER_DAYS = 31;
// One fiscal year plus half a year to file it: past this age a newer annual report should exist and is missing in the answer.
const MAX_AGE_DAYS = 550;

const isDay = x => typeof x === 'string' && Number.isFinite(Date.parse(x));
const daysBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / DAY_MS;

/**
 * Judge the raw answer of one full pull. Called once, before any row is chosen, joined, refilled or converted.
 * @param {object} answer cashFlow, balance and income: rows of one fundamentalsTimeSeries answer; otherEnds: annual period
 *   ends of the vendor's second answer; previous: stored packet or null; currency: reporting currency; asOf: time of the pull.
 * @param {{value: Function, day: Function}} read The mapper's own readers for an amount and for a date.
 * @returns {object} The field meta.runwayInputs: the inputs, or the reason why they are not usable.
 */
function runwayInputs({ cashFlow, balance, income, otherEnds = [], previous = null, currency, asOf }, { value, day }) {
  const refuse = reason => ({ reason });
  const today = day(asOf);
  // The one newest row, or null when a row has no usable date (it could be the newest) or two rows claim the same end.
  const newest = rows => {
    const ends = rows.map(r => day(r?.date));
    if (ends.some(e => !isDay(e) || e > today)) return null;
    const end = ends.slice().sort().pop();
    return ends.indexOf(end) === ends.lastIndexOf(end) ? { end, row: rows[ends.indexOf(end)] } : null;
  };
  if (!cashFlow?.length) return refuse('no-cash-flow');
  const flow = newest(cashFlow);
  if (!flow) return refuse('unusable-date');
  // Same line as the mapper's annual series: the vendor's free cash flow, else operating cash flow plus (negative) capex.
  const parts = [value(flow.row, 'operatingCashFlow', 'OperatingCashFlow'), value(flow.row, 'capitalExpenditure', 'CapitalExpenditure')];
  const freeCashFlow = value(flow.row, 'freeCashFlow', 'FreeCashFlow') ?? (parts.every(Number.isFinite) ? parts[0] + parts[1] : null);
  if (!Number.isFinite(freeCashFlow)) return refuse('no-usable-cash-flow');
  const { end } = flow;
  // No outflow is known from this one amount. Nothing else about the answer can take that away.
  if (freeCashFlow >= 0) return { end, ...(currency ? { currency } : {}), freeCashFlow };
  if (!income?.length) return refuse('no-income-statement');
  if (!currency) return refuse('no-currency');
  if (!newest(income)) return refuse('unusable-date');
  // The newest report may have arrived empty: any annual statement of this pull or of the stored packet shows that it exists.
  const known = [...income.map(r => day(r?.date)), ...otherEnds,
    ...['annualRevEnds', 'annualNetIncomeEnds', 'annualFCFEnds', 'annualBalanceEnds'].flatMap(k => previous?.annual?.[k] || [])];
  if (known.some(e => isDay(e) && e <= today && daysBetween(end, e) > NEWER_DAYS)) return refuse('newer-report-exists');
  if (daysBetween(end, today) > MAX_AGE_DAYS) return refuse('report-too-old');
  if (!balance?.length) return refuse('no-balance');
  const sheet = newest(balance);
  if (!sheet) return refuse('unusable-date');
  if (sheet.end !== end) return refuse('different-reports');
  const amount = (...keys) => value(sheet.row, ...keys);
  const cash = amount('cashAndCashEquivalents'), liquidFunds = amount('cashCashEquivalentsAndShortTermInvestments');
  const other = amount('cashAndShortTermInvestments'), receivables = amount('accountsReceivable', 'receivables');
  const currentAssets = amount('currentAssets', 'totalCurrentAssets'), totalAssets = amount('totalAssets');
  if (liquidFunds == null) return refuse('no-combined-line');
  if ([cash, liquidFunds, other, receivables, currentAssets, totalAssets].some(x => x != null && (!Number.isFinite(x) || x < 0))) return refuse('unusable-amount');
  // Cash is part of the combined line; that line and the receivables are separate parts of the current assets.
  if ((other ?? liquidFunds) !== liquidFunds || (cash ?? 0) > liquidFunds || liquidFunds > (totalAssets ?? Infinity) ||
      liquidFunds + (receivables ?? 0) > (currentAssets ?? Infinity)) return refuse('contradiction');
  return { end, currency, ...(cash == null ? {} : { cash }), liquidFunds, freeCashFlow };
}

/**
 * Read and validate the field; nothing is calculated here. Statement rows are only used to refuse: a hand-table correction of
 * these lines, or a packet whose shown cash flow has the other sign, means that field and row do not describe the same thing.
 * @param {object} s Prepared snapshot.
 * @param {?number} shown Newest present annual free cash flow of the packet's own rows.
 * @returns {object|undefined} The inputs of a firm with a cash outflow; {reason} = nothing may be judged; undefined = the
 *   field says nothing beyond the packet's rows (absent, no cash outflow, or an answer without any cash flow).
 */
function readRunwayInputs(s, shown) {
  const inputs = s?.meta?.runwayInputs;
  // An answer without any cash flow, also after a failed request, says nothing new: the packet's rows decide as before.
  if (inputs === undefined || inputs?.reason === 'no-cash-flow') return undefined;
  const refuse = reason => ({ reason });
  const { end, currency, freeCashFlow, liquidFunds, reason } = inputs || {};
  if (reason !== undefined) return refuse(reason);
  if (!isDay(end) || !Number.isFinite(freeCashFlow)) return refuse('malformed');
  if (freeCashFlow >= 0) return undefined;
  if (!currency || !Number.isFinite(liquidFunds) || liquidFunds < 0) return refuse('malformed');
  const corrected = field => (s.annual?.[field] || []).some(x => x?.financialCorrection || x?.financialMissing);
  if (s.meta._reportingCcyHandTableConflict || s.meta.financialStatementScale || corrected('annualFCF') || corrected('annualBalance')) return refuse('corrected-rows');
  if (shown !== null && shown >= 0) return refuse('other-sign');
  return { end, currency, freeCashFlow, liquidFunds };
}

module.exports = { runwayInputs, readRunwayInputs };
