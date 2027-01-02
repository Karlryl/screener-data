'use strict';
/**
 * lib/us-start-list.js: which US listings on no board enter the official chain, and the official reason for each that does not (W17, shadow).
 *
 * Reads what the caller hands in and writes nothing; no file, no network, no clock. The vendor's reason for leaving a listing out is never
 * read. A listing starts unless official evidence names a reason against it: what is missing or needs reading is no reason, and the
 * admission gate judges every started listing like all others.
 */
const { structExcludeReason } = require('../src/scoring/router.js');
const { issuerDedupGroups } = require('../src/scoring/score.js');
const { indexSicMap, sicSector } = require('./sic-sector.js');
const { indexSicRelease, releaseFor } = require('./sic-release.js');
const { REVENUE_ORDER, OTHER_TOTALS } = require('./sec-official-statements.js');

const DAY = 86400000;
const CURRENT_DAYS = 550;     // a year plus the longest legal deadline (four months for a 20-F) and two months of delay: an older annual report is none of today's firm
const YEAR_AGO_DAYS = 385;    // from the newest quarter back to the year-ago quarter, as in lib/official-admission.js
const ANNUAL = /^(10-K|10-KT|20-F|40-F)(\/A)?$/;                       // as in lib/official-period.js
const PERIODIC = /^(10-Q|10-QT|10-K|10-KT|20-F|40-F)(\/A)?$/;
/**
 * Forms a fund files about itself. Two things that look alike are not in it: N-PX, which every manager of a 13F portfolio files under its
 * own number 028- (Alphabet, Lennar, Rithm, banks, insurers), and forms 3 and 4 that carry the number of a fund the firm is an insider of
 * (KKR, Blackstone). So neither the form alone nor the number alone is proof, only a fund form under a number 811-.
 */
const FUND_FORM = /^(N-CSRS?|N-CEN|NPORT-(P|EX)|N-2(ASR|MEF)?)(\/A)?$/;
/** A business development company files 10-K; its own reports, its election or its fidelity bond stand under a number 814-. */
const BDC_FORM = /^(10-K|10-Q|N-54A|40-17G)(\/A)?$/;
const FUND_CODES = ['0000', '6726'];
/**
 * Codes whose title alone says that the firm is excluded, with that title. Not here: 4822 (message communications: network access or an
 * information service) and 6321 (accident and health: insurers beside health plans); configs/sic-code-release.json calls both mixed. Nor
 * 6022 (state banks) and 6311 (life insurers): the readings of #242 hold a firm of each code that is not excluded (State
 * Street, Voya); nor 4812 and 4813: Array Digital Infrastructure (4812) lives on leases; nor 6331: two thirds of Berkshire Hathaway's
 * revenue are contracts with customers, not premiums. One counterexample makes a code ambiguous
 * (docs/w17/board-criteria.md). Their firms start and need two readings.
 */
const PLAIN_TITLES = Object.freeze({
  6021: 'NATIONAL COMMERCIAL BANKS', 6029: 'COMMERCIAL BANKS, NEC', 6035: 'SAVINGS INSTITUTION, FEDERALLY CHARTERED',
  6036: 'SAVINGS INSTITUTIONS, NOT FEDERALLY CHARTERED', 6351: 'SURETY INSURANCE',
  6361: 'TITLE INSURANCE', 6399: 'INSURANCE CARRIERS, NEC' });
const EXCLUDED = Object.freeze({ 'balance-sheet-bank': 'bank', insurer: 'insurer', telecom: 'telecom', 'mortgage-reit': 'mortgage-trust' });
/**
 * Positive amounts under any of these count as revenue for the mark noRevenueInFacts; the mark decides nothing. The interest lines are the
 * income of a mortgage trust; interest on a biotech's cash is filed under other names.
 */
const REVENUE = Object.freeze({ 'us-gaap': [...REVENUE_ORDER, ...OTHER_TOTALS, 'InterestAndDividendIncomeOperating', 'InterestIncomeOperating', 'InterestIncomeDebtSecuritiesOperating', 'InterestAndFeeIncomeLoansAndLeases'], 'ifrs-full': ['Revenue', 'RevenueFromContractsWithCustomers'] });

const daysBefore = (asOf, n) => new Date(Date.parse(asOf) - n * DAY).toJSON().slice(0, 10);
const hasSuffix = (t) => /\.[A-Z]+$/.test(t);

/**
 * Whether a listing goes through the official chain: it stands on a board today or is started by this list.
 * @param {{b?: string, board?: (string|null), start?: boolean}} row Row of the universe file (b) or of a report of the chain (board).
 * @returns {boolean} True for a board listing and for a started one.
 */
function inStartList(row) {
  return !!(row.b || row.board || row.start === true);
}

/** The listings this list has to answer for: country United States, no exchange suffix, no board. */
const isOpen = (r) => r.c === 'United States' && !hasSuffix(r.t) && !r.b;

/** Filings by the data day, newest first, and whether the list shows all of them since a day. */
function filingsOf(subs, asOf) {
  const r = subs?.filings?.recent;
  if (!Array.isArray(r?.form) || !Array.isArray(r.fileNumber) || !Array.isArray(subs.filings.files) || !r.form.length) throw new Error('[us-start-list] filing list not readable: ' + subs?.cik);
  const all = r.form.map((form, i) => ({ form, filed: r.filingDate[i], accn: r.accessionNumber[i], period: r.reportDate[i] || null, number: r.fileNumber[i] || '' }));
  const complete = !subs.filings.files.length, oldest = all.reduce((a, f) => (f.filed < a ? f.filed : a), '9999');
  return { list: all.filter((f) => f.filed <= asOf).sort((a, b) => (a.filed < b.filed ? 1 : a.filed > b.filed ? -1 : 0)), complete, showsAllSince: (day) => complete || oldest < day };
}

const shown = (f) => f && { form: f.form, filed: f.filed, accn: f.accn };

/** The proof that the firm itself is a fund or a business development company, or null. */
function fundEvidence(filings, sic, asOf) {
  const since = daysBefore(asOf, CURRENT_DAYS), current = filings.list.filter((f) => f.filed >= since);
  const own = current.find((f) => FUND_FORM.test(f.form) && f.number.startsWith('811-')), report = current.find((f) => ANNUAL.test(f.form));
  if (own && ((!report && filings.showsAllSince(since)) || FUND_CODES.includes(sic))) return { kind: 'registered-investment-company', number: own.number, filing: shown(own) };
  const bdc = current.find((f) => BDC_FORM.test(f.form) && f.number.startsWith('814-')), ended = filings.list.find((f) => /^N-54C/.test(f.form));
  if (bdc && !(ended && ended.filed >= bdc.filed)) return { kind: 'business-development-company', number: bdc.number, filing: shown(bdc) };
  return null;
}

/** The exclusion the industry code names without a question, or null. */
function codeExclusion(sic, code) {
  const words = sicSector(sic, code.index);
  if (!words.sic || !Object.hasOwn(PLAIN_TITLES, words.sic)) return null;
  const title = code.titles[words.sic]?.title;
  if (title !== PLAIN_TITLES[words.sic]) throw new Error('[us-start-list] code ' + words.sic + ' has another title: ' + title);
  if (words.state !== 'mapped' || words.openExclusion || releaseFor(words.sic, code.release).state === 'alone') return null;
  const found = structExcludeReason({ meta: { sector: words.sector, industry: words.industry } });
  if (!found) return null;
  if (!EXCLUDED[found]) throw new Error('[us-start-list] unknown exclusion ' + found);
  return { kind: EXCLUDED[found], sic: words.sic, title, mapVersion: words.mapVersion };
}

/** What holds for every listing of a firm: { reason, evidence } or { reason: null, ... } when the firm starts. */
function judgeFirm(subs, code, asOf) {
  const filings = filingsOf(subs, asOf), sic = /^\d{1,4}$/.test(String(subs.sic || '')) ? String(subs.sic).padStart(4, '0') : null;
  const fund = fundEvidence(filings, sic, asOf);
  // Before no-periodic-report: a fund files none, and "fund" is the answer that says why.
  if (fund) return { reason: 'fund', evidence: fund };
  const annual = filings.list.find((f) => ANNUAL.test(f.form));
  // A firm without an annual report still has a code, and a quarterly report or the notice of a successor shows that figures exist.
  const reports = annual || filings.list.some((f) => PERIODIC.test(f.form) || /^8-K12[BG]/.test(f.form));
  if (!reports && filings.complete) return { reason: 'no-periodic-report', evidence: { filings: filings.list.length, newest: shown(filings.list[0]) || null, } };
  const excluded = codeExclusion(sic, code);
  if (excluded) return { reason: 'excluded-by-code:' + excluded.kind, evidence: excluded };
  return { reason: null, sic, annualReport: shown(annual) || null, notes: annual ? [] : [filings.complete ? 'no-annual-report-yet' : 'no-annual-report-in-a-cut-filing-list'] };
}

/**
 * The order of two listings of one firm of which none stands on a board; the first one starts. It follows issuerDedupComparator
 * (src/scoring/score.js) as far as official data go: a listing on a stock exchange before one traded over the counter, last the ticker.
 * Country, period and home market are the same for both; rank, covered axes and market value come from the vendor there and are not used.
 */
function mainFirst(subs) {
  const listed = (t) => { const x = subs.exchanges?.[(subs.tickers || []).indexOf(t)]; return x && x !== 'OTC' ? 1 : 0; };
  return (a, b) => listed(b) - listed(a) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * Answer for every US listing without a board: it starts, or it is out with one named reason and its evidence.
 * Order: not-common-stock; no-cik or left-sec-ticker-list; second-listing of a board listing with the same CIK; fund; no-periodic-report;
 * excluded-by-code; second-listing of a foreign line on a board, found by the issuer groups of score.js, when this one trades over the
 * counter. A line on a US exchange starts and names the foreign one in alsoOnBoard: only one of the two may stand on a board in the end.
 * Then, among the listings of one firm that would all start, second-listing for all but one.
 * @param {object} input rows: rows of the universe file, read are only t, n, c and b; ciks: `ciks` of ciks.json, tickers by CIK; subsOf: SEC
 *   submissions of a CIK; earlier: byTicker of the older ticker map; codeMap: content of configs/sic-board-map.json; codeRelease: content of
 *   configs/sic-code-release.json; asOf: data day; noCik: listings SEC's ticker list was asked for and does not hold.
 * @param {Array<{t: string, n: string, c: string, b?: string}>} input.rows Listings of the universe.
 * @param {Object<string, string[]>} input.ciks Tickers by CIK.
 * @param {string[]} input.noCik `noCik` of ciks.json.
 * @param {(cik: string) => object} input.subsOf Reader of the submissions; it must throw when a file is missing.
 * @param {Object<string, {cik: string, name: string}>} input.earlier Older ticker map.
 * @param {object} input.codeMap Code map.
 * @param {object} input.codeRelease Code release.
 * @param {string} input.asOf Data day.
 * @returns {{started: object[], out: object[]}} Together every listing without a board exactly once, in the order of the universe.
 * @throws {Error} When a ticker stands twice, a filing list cannot be read or the code map contradicts PLAIN_TITLES.
 */
function startList({ rows, ciks, noCik, subsOf, earlier, codeMap, codeRelease, asOf }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf || '')) throw new Error('[us-start-list] data day missing or invalid');
  const code = { index: indexSicMap(codeMap), titles: codeMap.codes, release: indexSicRelease(codeRelease) };
  const byTicker = new Map(), onBoard = new Map(), firms = new Map(), seen = new Set(), answers = [], waiting = new Map();
  for (const [cik, tickers] of Object.entries(ciks)) for (const t of tickers) { if (byTicker.has(t)) throw new Error('[us-start-list] ticker with two CIKs: ' + t); byTicker.set(t, cik); }
  for (const r of rows) {
    if (seen.has(r.t)) throw new Error('[us-start-list] listing twice: ' + r.t);
    seen.add(r.t);
    const cik = byTicker.get(r.t);
    if (r.b && cik) (onBoard.get(cik) || onBoard.set(cik, []).get(cik)).push({ ticker: r.t, board: r.b });
  }
  const lacking = new Set(noCik), named = rows.filter((r) => r.b || isOpen(r)).map((r) => ({ r, snapshot: { ticker: r.t, meta: { ticker: r.t, name: r.n, country: r.c } } }));
  const foreign = new Map(issuerDedupGroups(named).flatMap((group) => {
    const lines = group.filter((e) => e.r.b && hasSuffix(e.r.t)).map((e) => ({ ticker: e.r.t, board: e.r.b })).sort((a, b) => (a.ticker < b.ticker ? -1 : 1));
    return lines.length ? group.filter((e) => !e.r.b).map((e) => [e.r.t, lines]) : [];
  }));
  const firm = (cik) => { if (!firms.has(cik)) { const subs = subsOf(cik); firms.set(cik, { subs, ...judgeFirm(subs, code, asOf) }); } return firms.get(cik); };
  for (const r of rows.filter(isOpen)) {
    const cik = byTicker.get(r.t) || null, row = { ticker: r.t, name: r.n, cik }, put = (reason, evidence) => answers.push({ ...row, reason, evidence });
    if (/-P[A-Z]$/.test(r.t)) put('not-common-stock', { tickerForm: 'the SEC writes a preferred series as -P and its letter' });
    else if (!cik) {
      // tickersToday null: the earlier CIK is not among those looked up for this universe; that does not say the firm is gone (ATEK is AGXI).
      if (!lacking.has(r.t)) throw new Error('[us-start-list] ticker never looked up at the SEC: ' + r.t);
      const was = Object.hasOwn(earlier, r.t) ? earlier[r.t] : null;
      put(was ? 'left-sec-ticker-list' : 'no-cik', was ? { earlierCik: was.cik, earlierName: was.name, tickersToday: ciks[was.cik] || null } : {});
    } else if (onBoard.has(cik)) {
      // Sorted, so that the answer does not hang on the order of the file.
      put('second-listing', { main: [...onBoard.get(cik)].sort((a, b) => (a.ticker < b.ticker ? -1 : 1))[0], mainStands: 'on-a-board' });
    } else {
      const f = firm(cik);
      if (f.reason) { put(f.reason, f.evidence); continue; }
      const { subs, reason, evidence, ...facts } = f, lines = foreign.get(r.t), at = subs.exchanges?.[(subs.tickers || []).indexOf(r.t)];
      if (lines && (!at || at === 'OTC')) { put('second-listing', { main: lines[0], mainStands: 'on-a-board-abroad' }); continue; }
      const entry = { ...row, start: true, ...facts, ...(lines && { alsoOnBoard: lines }) };
      answers.push(entry); (waiting.get(cik) || waiting.set(cik, []).get(cik)).push(entry);
    }
  }
  for (const [cik, list] of waiting) {
    if (list.length < 2) continue;
    const order = mainFirst(firms.get(cik).subs), [main, ...others] = [...list].sort((a, b) => order(a.ticker, b.ticker));
    for (const x of others) answers[answers.indexOf(x)] = { ticker: x.ticker, name: x.name, cik, reason: 'second-listing', evidence: { main: { ticker: main.ticker, board: null }, mainStands: 'on-the-start-list' } };
  }
  return { started: answers.filter((x) => x.start), out: answers.filter((x) => !x.start) };
}

/**
 * Whether SEC companyfacts hold a positive revenue for the newest five quarters: a period of any length that ends between the newest
 * reported period and the year-ago one.
 * @param {object} facts Companyfacts of the firm.
 * @param {object} subs Submissions of the firm, for its newest reported period.
 * @param {string} asOf Data day; later filings do not count.
 * @returns {boolean|null} null when no periodic report names a period, or the facts hold no figure at all for these quarters.
 */
function revenueInFacts(facts, subs, asOf) {
  const newest = filingsOf(subs, asOf).list.filter((f) => PERIODIC.test(f.form) && f.period).reduce((a, f) => (f.period > a ? f.period : a), '');
  if (!newest) return null;
  const from = daysBefore(newest, YEAR_AGO_DAYS);
  const known = (x) => x.end >= from && x.filed <= asOf;
  if (!Object.values(facts?.facts || {}).some((space) => Object.values(space).some((c) => Object.values(c.units || {}).some((list) => list.some(known))))) return null;
  return Object.entries(REVENUE).some(([space, names]) => names.some((n) => Object.values(facts?.facts?.[space]?.[n]?.units || {})
    .some((list) => list.some((x) => x.start && x.val > 0 && x.end >= from && x.end <= daysBefore(newest, -20) && x.filed <= asOf))));
}

module.exports = { inStartList, startList, revenueInFacts };
