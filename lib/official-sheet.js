'use strict';
/**
 * lib/official-sheet.js: what a printed balance sheet names beside the figures the statement store took from it (W17 step 7). SHADOW.
 *
 * The store takes the rows it understands and says nothing about the others. These rules read the words of the rows that were not taken:
 * a financing liability outside total debt, securities outside the short-term investments, leases and redeemable claims printed apart.
 * They empty a figure or name an amount beside it; no amount found by a word is ever added to a figure or taken off it.
 * Pure functions: no file, no network, no clock.
 */
const { keyOf } = require('./sec-printed-lines.js');

const has = (c) => Number.isFinite(c?.value);
const conceptOf = (r) => r.concept.replace(/^us-gaap:/, '');
/** Printed name with plain dashes, without a footnote behind it. */
const words = (r) => r.label.replace(/[‐-―−]/g, '-').replace(/\s*\((in|note|notes|see)\b[^)]*\)/gi, '').trim();
/** The name of the concept as words: "BankAcceptancesPayable" is "Bank Acceptances Payable". */
const conceptWords = (r) => r.concept.replace(/^[^:]*:/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
const named = (r) => ({ label: r.label, concept: conceptOf(r), value: r.value });

/** Money that was borrowed, whatever the firm calls it. Trade payables that a bank pays first (structured payables, supply chain finance), overdrafts and collateral to give back belong to it. */
const FINANCING = new RegExp([
  /\b(borrow\w*|loans?|debts?|indebtedness|debentures?|bonds?|notes?|overdrafts?|convertible|commercial paper|mortgages?|revolv(er|ing)|floor ?-?plan|bank acceptances?|intermediation|securiti[sz](ed|ations?)|failed sales?|repurchase (agreements?|obligations?)|sold under)\b/,
  /\b(credit|loan|bank|warehouse) (facilit(y|ies)|agreements?|lines?)\b|\blines? of credit\b|\bpayable to banks?\b|\badvances from (the )?(affiliate|related|parent|shareholder|stockholder|federal|bank)|\bsale[- ](and[- ])?lease-?backs?\b/,
  /\bfinanc(e|es|ed|ing|ings|ial) (\w+ )?(obligations?|liabilit(y|ies)|arrangements?|payables?|programs?|facilit(y|ies)|agreements?)\b/,
  /\b(supply chain|supplier|vendor|inventory|product|litigation|premium|equipment|construction|receivables?|deposits?|royalty) financ(e|ing)\b|\bstructured (\w+ )?payables?\b/,
  /\bobligations? to (return|deliver)\b|\bsales? of (the )?future\b|\bfuture royalt|\brevenue interest/,
].map((r) => r.source).join('|'), 'i');
/** Names with these words are no borrowed money: running costs, assets, the costs of a loan, and totals that hold equity. */
const NOT_FINANCING = /\baccrued\b|\binterest payable\b|\b(accounts?|notes?|loans?) receivable\b|\bdeferred\b|\btax(es)?\b|\bderivatives?\b|\bnot yet purchased\b|\bfinancial (instruments?|guarantees?)\b|\b(preferred|common) (stock|shares|units)\b|^(less:? |net )?(unamortized|debt issuance|discount)|^total (capitalization|equity)\b/i;
/** A lease in a name. It has a field of its own; what else stands in the name still counts. */
const LEASES = /\b((finance|financing|financial|capital|operating|right-of-use|direct)[, ]*(and |& |or )?)*leas(e|es|ing)\b( (and other )?(obligations?|liabilit(y|ies)|payables?|arrangements?|financing obligations?))?/i;
/** Concepts that name debt only to leave it out, or the sum of debt and equity. */
const NO_LOAN_CONCEPT = /OtherThan|ExcludedFrom|Capitalization|Receivable/;
/** Money that others have lent a bank of the firm (WEX, Harley-Davidson, Pitney Bowes). "Deposits" of customers, tenants or subscribers alone are prepayments. */
const BANK_DEPOSITS = /\bdeposits? (at|with|of|in) [\w .&'’]*\bbank\b|\bbank deposits\b|\b(short|long)-term deposits?\b|^(total )?(current |non-?current |interest-bearing |brokered |savings |time )*deposits?(,? (net|current|non-?current))*$/i;
/** Securities and deposits that belong to the liquid funds. */
const SECURITIES = /\binvest(ment|ments|ed)\b|\bsecurities\b|\btreasur(y|ies)\b|\b(time|term|bank|short-?\s?term) deposits?\b|\bcertificates? of deposits?\b|\bmoney market\b|\bcommercial paper\b|\bgovernment (bonds|obligations)\b/i;
/** Names that hold one of these words and mean something else: money that is bound or not the firm's own, loans, real estate, shares in other firms. */
const NOT_SECURITIES = /\breceivables?\b|^accrued\b|\brestricted\b|\bequity[- ]method\b|\bheld[- ]for[- ](sale|investment)\b|\bprepaid\b|\bsegregated\b|\bescrow\b|\bleas(e|es|ing)\b|\btax\b|\bloans?\b|\bborrowed\b|\bresale\b|\bderivatives?\b|\bunconsolidated\b|\baffiliate[sd]?\b|\bjoint ventures?\b|\bpartnerships?\b|\bpartially owned\b|\breal estate\b|\bpropert(y|ies)\b|\bcustomers?\b|\bclients?\b|\bfiduciary\b/i;
/** The concept speaks where the printed name does not (Carvana: "Beneficial interests in securitizations"). */
const SECURITIES_CONCEPT = /^(AvailableForSale|DebtSecurities|EquitySecurities|HeldToMaturity|MarketableSecurities|TradingSecurities)/;
const NOT_SECURITIES_CONCEPT = /RealEstate|Affiliates|EquityMethod|Mortgage/;
/** "Temporary cash investments" are cash. */
const CASH_INVESTMENTS = /\bcash investments?\b/gi;
const FINANCE_LEASE = /\b(financ(e|ing|ial)|capital) leas(e|es|ing)\b/i, FINANCE_LEASE_CONCEPT = /^FinanceLeaseLiability(Current|Noncurrent)?$/;
const REDEEMABLE = /(?<!\bnon-?)\bredeemable\b|\btemporary equity\b|\bmezzanine\b|\bsubject to (possible )?redemption\b/i, REDEEMABLE_CONCEPT = /^(TemporaryEquityCarryingAmount|RedeemableNoncontrollingInterestEquity(\w*)(Carrying|Fair|Redemption)(Amount|Value)$)/;

/**
 * The balance sheet of one day out of the printed statements of a filing. A filing of several registrants prints several sheets; the right one has the total assets of the record.
 * @param {object[]|null} statements Printed statements of the filing ({ kind, rows, tol }).
 * @param {string} end Report day.
 * @param {number} assets Total assets of the record on that day.
 * @returns {{rows: object[], tol: number, partsOnly: object[]}|null} Rows with an amount on that day, in printed order, and rows that only parts of the firm fill; null when no printed sheet fits.
 */
function sheetOf(statements, end, assets) {
  const key = keyOf({ end });
  for (const s of statements || []) {
    if (s.kind !== 'balance') continue;
    const tol = s.tol ?? 0.01, rows = s.rows.filter((r) => Number.isFinite(r.values[key])).map((r) => ({ concept: r.concept, label: r.label, value: r.values[key] }));
    if (rows.some((r) => conceptOf(r) === 'Assets' && Math.abs(r.value - assets) <= tol)) return { rows, tol, partsOnly: s.rows.filter((r) => Object.values(r.values).every((v) => v === null)).map((r) => ({ concept: r.concept, label: r.label })) };
  }
  return null;
}

/** Whether two sums of printed amounts are the same within the rounding of the page. */
const same = (a, b, count, tol) => Math.abs(a - b) <= tol * Math.max(4, 2 * count);

/** The adjoining rows above (step -1) or below (step 1) a row that add up to it; empty when none do. */
function runOf(rows, i, tol, step) {
  for (let j = i + step, sum = 0; j >= 0 && j < rows.length && !/^(Assets|Liabilities)(Current)?$/.test(conceptOf(rows[j])); j += step) {
    sum += rows[j].value;
    if (rows[j].value && same(sum, rows[i].value, Math.abs(j - i), tol)) return step < 0 ? rows.slice(j, i) : rows.slice(i + 1, j + 1);
  }
  return [];
}
/** The parts of a printed total, above it or below it. A run that the test turns down is none: they add up by chance (AMC: leases and deferred tax beside its borrowings). */
const partsOf = (rows, i, tol, fits = () => true) => [-1, 1].map((step) => runOf(rows, i, tol, step)).find((run) => run.length && fits(run)) || [];

/** The rows a figure of the record was taken from, with the rows that are parts of them; null when the printed rows do not give the figure. */
function countedRows(sheet, side, cell, fits) {
  const taken = [];
  for (const c of cell.concept.split(' + ')) { const r = side.find((x) => conceptOf(x) === c && !taken.includes(x)); if (!r) return null; taken.push(r); }
  if (!same(taken.reduce((a, r) => a + r.value, 0), cell.value, taken.length, sheet.tol)) return null;
  return new Set([...taken, ...taken.flatMap((r) => partsOf(side, side.indexOf(r), sheet.tol, fits))]);
}

const EQUITY_ROW = /^(PreferredStock|CommonStock|CommonUnits|AdditionalPaidIn|RetainedEarnings|AccumulatedOtherComprehensive|TreasuryStock|UnearnedESOP|MembersEquity|PartnersCapital|StockholdersEquity)/, EQUITY_TOTAL = /^(StockholdersEquity|MembersEquity|PartnersCapital)(IncludingPortionAttributableToNoncontrollingInterest)?$/;
/**
 * The rows of the liabilities and of what stands between them and equity: all rows but those of the assets, of equity and the last total.
 * A row that the data print behind the last total (Crane) belongs to them. Utilities print equity above their debt.
 */
function creditSide({ rows }) {
  const assets = rows.findIndex((r) => conceptOf(r) === 'Assets'), last = rows.findIndex((r) => conceptOf(r) === 'LiabilitiesAndStockholdersEquity');
  const side = (last >= 0 && last < assets ? rows.slice(0, last) : rows.slice(assets + 1)).filter((r) => conceptOf(r) !== 'LiabilitiesAndStockholdersEquity');
  const first = side.findIndex((r) => EQUITY_ROW.test(conceptOf(r))), total = side.findIndex((r, i) => first >= 0 && i >= first && EQUITY_TOTAL.test(conceptOf(r)));
  return total < 0 ? side : [...side.slice(0, first), ...side.slice(total + 1)];
}

/** Rows of a side that a test accepts, without the counted ones and without a total of counted or of accepted rows. */
function uncounted(sheet, side, counted, accepts, fits) {
  const hits = side.filter((r) => r.value && !counted.has(r) && accepts(r));
  const parts = (r, test) => partsOf(side, side.indexOf(r), sheet.tol, test);
  return hits.filter((r) => !parts(r, (run) => (run.length > 1 || /\btotal\b/i.test(words(r))) && (!fits || fits(run))).some((x) => counted.has(x)) && !(/^(total|temporary equity)\b/i.test(words(r)) && parts(r, (run) => run.every((x) => hits.includes(x))).length)).map(named);
}

/** What a name is about, without what it nets, leaves out or includes ("Long-term debt, net of deferred financing costs"). */
const subject = (text) => text.replace(/(?<=\w.*)[ ,]+\(?(net of|less|excluding|including|includes)\b.*$/i, '');
const isFinancing = (text) => { const t = text.replace(new RegExp(LEASES, 'gi'), ' '); return FINANCING.test(t) && !NOT_FINANCING.test(subject(t)); };
const financing = (r) => isFinancing(words(r)) || (!LEASES.test(words(r)) && !NOT_FINANCING.test(subject(words(r))) && !NO_LOAN_CONCEPT.test(r.concept) && isFinancing(conceptWords(r)));
const financeLease = (r) => (FINANCE_LEASE.test(words(r)) || FINANCE_LEASE_CONCEPT.test(conceptOf(r))) && !/\boperating\b/i.test(words(r));
const redeemable = (r) => !/Shares|ParOrStatedValue/.test(conceptOf(r).replace('PerformanceShares', '')) && !/\b(derivatives?|distributions?|dividends?)\b/i.test(words(r)) && (REDEEMABLE.test(words(r)) || REDEEMABLE_CONCEPT.test(conceptOf(r))) && !/^total\b.*\b(liabilities|(?<!temporary |mezzanine )equity)\b/i.test(words(r));

/** Parts of a debt total hold a loan, and beside it only leases, redeemable stock and costs of the loan. */
const partsOfDebt = (run) => run.some(financing) && run.every((r) => financing(r) || LEASES.test(words(r)) || redeemable(r) || /\bunamortized\b|\bdiscounts?\b|\bpremiums?\b|\bissuance costs?\b/i.test(words(r)));
const bankDeposits = (r) => BANK_DEPOSITS.test(words(r));
/** A counted row that no word shows to be borrowed: "long-term obligations" under a concept of the firm's own (Innodata) or under other liabilities (HNI) can be pensions, unless that concept names debt (LKQ). */
const unproven = (r) => /:|^OtherLiabilities/.test(conceptOf(r)) && /\blong-term obligations?\b/i.test(words(r)) && !isFinancing(words(r)) && !/Debt|Borrow|Loan|Notes|Bonds|Credit/i.test(r.concept.replace(/^[^:]*:/, ''));

/**
 * What the liabilities name outside total debt.
 * The printed name decides whether a row is financing; the name of the concept only where the printed one speaks of no lease, tax or interest.
 * @param {{rows: object[], tol: number}} sheet Result of sheetOf.
 * @param {{value: number, concept: string}|null} debt Total debt of the record; its concept names the counted rows. null: none was counted.
 * @returns {{financing: object[], financeLeases: object[], redeemable: object[], deposits: object[], unproven: object[]}|null} Rows as { label, concept, value }, unproven among the counted ones; null when the printed rows do not give the total debt.
 */
function besideDebt(sheet, debt) {
  const side = creditSide(sheet), counted = debt ? countedRows(sheet, side, debt, partsOfDebt) : new Set();
  if (!counted) return null;
  const find = (accepts) => uncounted(sheet, side, counted, accepts, partsOfDebt);
  return { financing: find(financing), financeLeases: find((r) => financeLease(r) && !financing(r)), redeemable: find((r) => redeemable(r) && !financing(r)), deposits: find((r) => bankDeposits(r) && !financing(r)), unproven: [...counted].filter(unproven).map(named) };
}

/** Rows of the assets among which short-term securities stand: the current assets, or on a sheet without that part all assets. */
function liquidSide({ rows, tol }, cash) {
  const at = (c) => rows.findIndex((r) => conceptOf(r) === c), assets = at('Assets'), last = at('LiabilitiesAndStockholdersEquity');
  const side = rows.slice(last >= 0 && last < assets ? last + 1 : 0, assets), total = side.findIndex((r) => conceptOf(r) === 'AssetsCurrent');
  if (total < 0) return { side, divided: false };
  // Current assets begin at the row from which on all rows add up to their total, or else at cash. Utilities print their plant and long-term investments first.
  let from = -1;
  for (let i = total - 1, sum = 0; i >= 0 && from < 0; i--) { sum += side[i].value; if (side[i].value && same(sum, side[total].value, total - i, tol)) from = i; }
  // That row can be a total itself ("Total cash and investments"); its parts stand above it.
  from = from < 0 ? Math.max(0, side.findIndex((r) => has(cash) && cash.concept.split(' + ').includes(conceptOf(r)))) : from - runOf(side, from, tol, -1).length;
  return { side: side.slice(from, total), divided: true };
}

/**
 * Rows that name securities or time deposits and are not among those the record counted.
 * @param {{rows: object[], tol: number}} sheet Result of sheetOf.
 * @param {{value: number|null, concept: string}|undefined} cash Cash of the record.
 * @param {{value: number|null, concept: string}|undefined} taken Short-term investments of the record.
 * @returns {{rows: object[], divided: boolean}} The rows, and whether the sheet prints current assets apart; without that part a row does not say its term.
 */
function besideCash(sheet, cash, taken) {
  const { side, divided } = liquidSide(sheet, cash), counted = new Set([cash, taken].flatMap((c) => [...((has(c) && countedRows(sheet, side, c)) || [])]));
  const securities = (r) => (SECURITIES.test(words(r).replace(CASH_INVESTMENTS, ' ')) || SECURITIES_CONCEPT.test(conceptOf(r))) && !NOT_SECURITIES.test(words(r)) && !NOT_SECURITIES_CONCEPT.test(r.concept);
  // A total of rows that were judged one by one says nothing new, whatever they are (Omega: "Total investments" of its buildings).
  return { divided, rows: uncounted(sheet, side, counted, (r) => securities(r) && !(/^total\b/i.test(words(r)) && partsOf(side, side.indexOf(r), sheet.tol).length)) };
}

/**
 * Why a sheet that prints cash gives no figure for it.
 * @param {{rows: object[], tol: number}} sheet Result of sheetOf.
 * @returns {string|null} The reason; null when no row names cash.
 */
function whyNoCash(sheet) {
  const { side } = liquidSide(sheet), free = (r) => /\bcash\b/i.test(words(r).replace(/\brestricted cash( equivalents| (and|&) (restricted )?cash equivalents)?/gi, ' ')) && !/^restricted\b|\bsegregated\b|\bheld for\b|\bcustomers?\b|\bsurrender\b|\bcollateral\b/i.test(words(r));
  const rows = side.filter((r) => r.value && free(r));
  if (rows.some((r) => /\brestricted\b/i.test(words(r) + ' ' + conceptWords(r)))) return 'cash-together-with-restricted-cash';
  if (rows.length) return 'cash-row-not-understood';
  return sheet.partsOnly.some((r) => !/^(us-gaap:)?Liabilit/.test(r.concept) && free(r)) ? 'printed-only-for-parts-of-the-firm' : null;
}

module.exports = { sheetOf, besideDebt, besideCash, whyNoCash };
