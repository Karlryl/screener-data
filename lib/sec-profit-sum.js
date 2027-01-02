'use strict';
/**
 * lib/sec-profit-sum.js: the second gate before a net income, the sum on the page (W17 step 2l). Pure.
 *
 * Four blind readings of #274 each found another wording, and then a filed concept, behind which a share of somebody else passed for the profit of the parent. So here
 * neither the name of a row nor its concept proves anything alone, and the firm's own name is not read. A figure stands only where the page adds up to it: the profit
 * of all holders less every minority, and every row on the way from the last cost to earnings per share is one of the kinds below. A row is known by its words, all of
 * them on the lists of one kind, and the filed concept must not say another. A word nobody has listed empties the figure, and so does any contradiction.
 * It only ever refuses: what lib/sec-profit-rows.js has refused stays refused, whatever the sum says (netIncomeRow in lib/sec-printed-lines.js asks both).
 * What neither can see is named in docs/w17/firmenreihen.md, beside the counts.
 */
const { NOT_KNOWN, NO_SUM, LISTS } = require('./sec-profit-rows.js');
const { set, LINK, OTHERS, CLAIMS, HOLDERS, COMMON, BESIDE, COSTS, SHARE, MINORITY, REVALUED, BESIDE_PROFIT, ALL, IN_SUBSIDIARY, COMPREHENSIVE, PER_SHARE_CONCEPT } = LISTS;
/** Words of a claim: those of the first gate, and the general partnership. */
const CLAIM = /\b(preferred|preference|participating|unvested|nonvested|restricted|deemed|incentive|general partner(s|ship)?|accretion|redemption)\b/;
/** The filed concepts under which each kind really occurs; another concept contradicts the name. A concept of the firm's own says nothing. */
const FILED_AS = {
  all: /^(ProfitLoss|NetIncomeLoss|IncomeLossFromContinuingOperations|IncomeLoss(FromContinuingOperations)?IncludingPortionAttributableToNoncontrollingInterest|NetIncomeLossIncludingPortionAttributableToNonredeemableNoncontrollingInterest|NetIncomeLossAvailableToCommonStockholders(Basic|Diluted)|ComprehensiveIncomeNetOfTax(IncludingPortionAttributableToNoncontrollingInterest)?)$/,
  holder: /^(ProfitLoss|NetIncomeLoss|IncomeLossAttributableToParent|IncomeLossFromContinuingOperations|NetIncomeLossAvailableToCommonStockholders(Basic|Diluted))$/,
  common: /^(ProfitLoss|NetIncomeLoss|IncomeLossFromContinuingOperations|NetIncomeLossAvailableToCommonStockholders(Basic|Diluted)|NetIncomeLossAllocatedToLimitedPartners|NetIncomeLossFromContinuingOperationsAvailableToCommonShareholders(Basic|Diluted))$/,
  others: /Noncontrolling|MinorityInterest/,
  claim: /Preferred|Participating|Restricted|Dividends|TemporaryEquity|GeneralPartner|Redemption|Undistributed|DownRound|NetIncomeLossAvailable|MinorityInterestChange|Noncontrolling/,
};

const flat = (s) => s.replace(/([a-z])(?=[A-Z][a-z])/g, '$1 ').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\((see )?notes?( ?([0-9]+|[a-z]|and)\b,?| ?\([a-z0-9]\)| ?&)+\)|\((in )?(us|u\.s\.)? ?(dollars|thousands|millions)[^)]*\)|\(related part(y|ies)\)|\([a-z]\)$/g, ' ').replace(/\bcont ops\b/g, 'continuing operations').replace(/\bdisc ops\b/g, 'discontinued operations').replace(/(operations|inc|stockholders|shareholders|stock|shares?)(net|basic|diluted)\b/g, '$1 $2').replace(/['’]s\b/g, '').replace(/['’]/g, '').replace(/\b([a-z])\.(?=[a-z]\b)/g, '$1').replace(/\binc\.s\b/g, 'inc').replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = (s) => flat(s).split(' ').filter(Boolean);
/** A label in the words of the lists above. The firm's name stays in it as any other words do: it proves nothing. */
function plain(label) {
  const words = tokens(label.replace(/\bnon-?\s?controlling\b/gi, 'nci').replace(/\bnon-(redeemable|voting|vested|convertible)/gi, 'non$1').replace(/\bnon-?\s?consolidated\b/gi, 'nonconsolidated')).filter((w) => w !== 's' && !/^\d+$/.test(w));
  return words.map((w) => (w === 'nci' ? 'NCI' : /^(stock|share)(holder|owner)s?$/.test(w) ? 'SH' : w)).join(' ').replace(/\b(stock|share) holders?\b/g, 'SH').replace(/\b(income|loss|losses|earnings|profit|profits)( (or )?(income|loss|losses|earnings|profit|profits))*\b/g, 'P').replace(/\b(class|series)( (and|[a-z0-9]{1,2}))+\b/g, '$1').replace(/\brestricted (?=(cash|investments?)\b)/g, '');
}

/** A row with an amount per share: its concept and its name both have to say so, or the name says nothing but profit. In the data sets such an amount stands undivided. */
const PER_AMOUNT = /\b(per|basic|diluted|dilutive|eps|ads|adss|adr|adrs)\b/, COUNTED = /\b(per|basic|diluted|dilutive|weighted|average|outstanding|shares|units|ads|adss|adr|adrs)\b/, COUNT = /WeightedAverage|Outstanding|NumberOf/, ONLY_PROFIT = /^(net )?(P )?(from )?((dis)?continu(ing|ed) operations)?$/;
const HOLDER = /\b(SH|\w*holders?|partners?|members?|owners?|series|class|predecessor|prior (to|period)|ipo)\b/, GETS = /\b(dividends?|distributions?|attributable|allocat\w+)\b/;
/** Whether the words speak of somebody who has a share. */
const speaks = (l) => CLAIM.test(l) || MINORITY.test(l) || HOLDER.test(l) || GETS.test(l);
/** A profit named after whoever gets it, and the filed concepts of such a row. */
const TO = /^(consolidated )?(net )?P (net of tax(es)? )?(attributable|attributed|available|applicable|allocated|allocable) (to|for) /, OF_COMMON = /\b(common|ordinary|class|units?|unitholders|limited partners|shares|basic|diluted)\b/;
const PROFIT_FILED = /^(NetIncomeLoss|ProfitLoss|NetIncomeLossAvailableToCommonStockholders(Basic|Diluted))$/;
/** Concepts that speak of holders. Under a name that does not, one of the two is wrong. */
const HOLDER_FILED = /Preferred|Preference|Noncontrolling|Minority|Dividend|Distribution|Partner(?!ship)|Member|Participating|Redeem|Redemption|TemporaryEquity|Unit(?!ed)|Class|[Hh]older|Allocat|Undistributed/;
const filedForHolders = (concept) => HOLDER_FILED.test(concept.replace(/^[^:]*:/, '').replace(/(IncludingPortion\w*|Extraordinary\w*|Before\w*|Excluding\w*)NoncontrollingInterests?\w*$|MinorityInterestAndIncomeLossFromEquityMethodInvestments$|AvailableToCommon(Stock|Share)holders(Basic|Diluted)|(NetOf|And)Dividends\w*$|InterestAndDividend\w*|DividendIncome\w*/g, ''));

/**
 * What a row is: 'all', 'holder' and 'common' are profits (of all holders, of somebody the row names, of common holders), 'others' and 'claim' what is taken from them,
 * 'part' a profit by business, 'beside' comprehensive income, 'share' a figure per share or a count.
 * @param {{concept: string, label: string}} row A row of the statement. @param {number} v Its amount in the column that is read: only an amount below 10,000 can be one per share by its size.
 * @returns {string|null} The kind, null when the row is on no list.
 */
function kindOf(row, v) {
  const id = row.concept.replace(/^us-gaap:/, ''), filed = row.concept.startsWith('us-gaap:') ? id : null;
  // One amount for the net and the comprehensive income: the firm has no other comprehensive income, and the row is judged as the net one.
  const l = plain(row.label).replace(/^((?:less |total |consolidated )*)(net )?(P )?and (other )?comprehensive P\b/, '$1net P'), only = (...lists) => l.split(' ').every((w) => LINK.has(w) || lists.some((s) => s.has(w)));
  if (PER_SHARE_CONCEPT.test(id)) return (COUNT.test(id) ? COUNTED : PER_AMOUNT).test(l) || /per share|in shares|per unit|\$ \/ (shares|unit)|usd per/i.test(row.label) || ONLY_PROFIT.test(l) || (!COUNT.test(id) && Math.abs(v) < 1e4) ? 'share' : null;
  if (/\bper\b.*\b(share|ads)\b/.test(l) && !filed && l.split(' ').every((w) => SHARE.has(w))) return 'share';
  const kind = (() => {
    // What is left in the firm at the end of the year follows the profit in some statements (National Fuel Gas) and is nobody's share of it.
    if (/RetainedEarnings|^DividendsCommonStock/.test(id)) return CLAIM.test(l) || MINORITY.test(l) || HOLDER.test(l) ? null : 'beside';
    // The share of others by business: the concept says whose, the name of which business.
    if (/Noncontrolling|MinorityInterest/.test(id) && !/Including|Comprehensive|Before/.test(id) && /^(net )?(P from )?(dis)?continu(ing|ed) operations( net of tax(es)?)?$/.test(l)) return 'others';
    // Beside a basic amount the diluted one adds back what a conversion would save (Coinbase): part of the earnings per share, and no profit of anybody.
    if (id === 'NetIncomeLossAvailableToCommonStockholdersDiluted' && /\bdiluted\b/.test(l) && !CLAIM.test(l) && !MINORITY.test(l)) return 'part';
    if (ALL.test(l) || (id === 'ProfitLoss' && /^(consolidated )?(net )?P (from|of) consolidated (operations|group)$/.test(l))) return 'all';
    if (/^(net )?P available for distribution( to SH)?$/.test(l) || (/^NetIncomeLossAvailableToCommonStockholders(Basic|Diluted)$/.test(id) && TO.test(l) && !MINORITY.test(l) && !CLAIM.test(l) && !/\b(other|series|members?|sub(ordinated)?)\b/.test(l))) return 'common';
    if (/\b(net of( \w+)* amounts|including( \w+)*) attributable to NCI/.test(l) && /^(net )?P from (dis)?continu(ing|ed) operations\b/.test(l)) return 'part';
    if (/comprehensive/.test(l)) return CLAIM.test(l) || /predecessor|prior/.test(l) ? null : 'beside';
    if (COMPREHENSIVE.test(id) && !/^(total |consolidated )*net P\b(?! gain on\b)/.test(l) && !(MINORITY.test(l) && /Noncontrolling/.test(id))) return CLAIM.test(l) || MINORITY.test(l) || HOLDER.test(l) ? null : 'beside';
    if (BESIDE_PROFIT.test(l) && l.split(' ').every((w) => BESIDE.has(w))) return CLAIM.test(l) || MINORITY.test(l) || /predecessor|prior to/.test(l) ? null : 'beside';
    if (/\badjustments?\b/.test(l) && /\bP\b/.test(l) && !MINORITY.test(l) && !CLAIM.test(l)) return null;
    if (/^(basic|diluted|basic and diluted)$/.test(l)) return /Available|^NetIncomeLoss$/.test(id) ? 'common' : null;
    if (/\bpre tax(es)?\b|\b(before|excluding|predecessor|prior|pre)\b/.test(l)) return null;
    if (MINORITY.test(l) && REVALUED.test(l)) return !/attributable to and|\b(preferred|preference|participating)\b/.test(l) && only(OTHERS, CLAIMS, set('change')) ? 'claim' : null;
    if (MINORITY.test(l) && /\badjustments?\b/.test(l) && !/\bP\b/.test(l)) return null; // to their redemption value, or their share itself
    if (MINORITY.test(l)) return !CLAIM.test(l) && !/\b(common|ordinary) (SH|stock|shares?)\b/.test(l) && (only(OTHERS) || IN_SUBSIDIARY.test(l)) ? 'others' : null;
    if (CLAIM.test(l)) return only(CLAIMS) || (/\bchange in redemption value\b/.test(l) && only(CLAIMS, set('change'))) ? 'claim' : null;
    if (/^((other )?consolidated subsidiaries|operating partnership|limited partners interests in consolidated partnerships|exchangeable operating partnership units)$/.test(l)) return /Noncontrolling|Subsidiar/.test(id) ? 'others' : null;
    if (/\b(continuing|discontinued)\b/.test(l)) return only(HOLDERS, COMMON) || (/\bdiscontinued\b/.test(l) && only(COSTS)) || (/^(net )?P (attributable to .* )?from (dis)?continu(ing|ed) operations\b/.test(l) && !HOLDER.test(l)) ? 'part' : null;
    if (/^owners of the company$|^controlling interests?$/.test(l)) return 'holder';
    if (/^(limited partners?|unitholders)( interests?)?( in (net )?P)?$/.test(l)) return 'common';
    if (TO.test(l)) { const who = l.replace(TO, ''); return /\b(other|series|members?|sub(ordinated)?)\b/.test(who) && !/\bunits? .*members?\b/.test(who) ? null : OF_COMMON.test(who) ? 'common' : 'holder'; }
    if (/^((basic|diluted) )?(net )?P( (basic|diluted))?$/.test(l)) return 'common';
    if (/\bP\b/.test(l) && PROFIT_FILED.test(filed) && !/\b(series|members?|other|sub(ordinated)?|per|extraordinary|adjusted?|tax(es)?)\b/.test(l)) return OF_COMMON.test(l) ? 'common' : 'holder';
    if (/^(equity holders|owners) of /.test(l) && filed === 'NetIncomeLoss') return 'holder';
    return null;
  })();
  if (kind === 'all' && filed && !FILED_AS.all.test(filed) && COMPREHENSIVE.test(filed)) return 'beside';
  if (kind === 'claim' && !MINORITY.test(l) && /Noncontrolling|MinorityInterest/.test(filed)) return null; // named after preferred holders and filed as the share of a minority
  if ((kind === 'part' || kind === 'beside') && filed && filedForHolders(filed) && !/^DividendsCommonStock/.test(id) && !/Noncontrolling/.test(id)) return null;
  return !kind || !filed || !FILED_AS[kind] || FILED_AS[kind].test(filed) || (kind === 'others' && /ComprehensiveIncome/.test(filed)) ? kind : null;
}

/** Whether some of the amounts, each with either sign, add up to a step. */
function someAddUp(parts, step, near) {
  const run = (i, left) => (i === parts.length ? near(left) : run(i + 1, left) || run(i + 1, left - parts[i]) || run(i + 1, left + parts[i]));
  return parts.length <= 9 && run(0, step);
}

/** The rows that can end the costs, each by its filed concept and its printed name. */
const ENDS = [
  ['tax', /^us-gaap:(IncomeTaxExpenseBenefit\w*|(?!Discontinued)\w*BeforeIncomeTax\w*)$/, /\b(tax|taxes|taxation)\b/],
  ['operating', /^us-gaap:OperatingIncomeLoss$/, /\b(operating (P|margin)|(P|margin) from (\w+ )?operations?)\b/],
  ['costs', /^us-gaap:(CostsAndExpenses|OperatingExpenses|BenefitsLossesAndExpenses|OperatingCostsAndExpenses|NoninterestExpense|InvestmentIncomeInvestmentExpense|InvestmentCompanyExpense\w*)$/, /^(total|net) .*\b(expenses?|costs)\b/],
  ['costs', /^us-gaap:(NetInvestmentIncome|InvestmentIncomeOperatingAfterExpenseAndTax)$/, /^(total )?net investment P\b/],
];
const END_WORDS = set('operating operational cost costs general administrative gross deductions revenue revenues vessel pretax pre group mining excise franchise federal state foreign current deferred operations margin total net investment expenses noninterest non benefits benefit losses claims including excluding related charges');
/** Which kind of end a row is, or null; what follows "before" says only what is still to come. */
function endOf(row, l) {
  const said = l.replace(/\bbefore\b.*$/, 'before');
  if ((/\bnet of\b/.test(l) && !/^net of/.test(l) && !/before/.test(l)) || /discontinued/.test(l) || speaks(said) || !said.split(' ').every((w) => LINK.has(w) || COSTS.has(w) || END_WORDS.has(w))) return null;
  return (ENDS.find(([, concept, name]) => concept.test(row.concept) && name.test(l)) || [null])[0];
}
/** The words of a cost: those of the lists that speak of no holder, in the singular or the plural. */
const COST_WORDS = new Set([...LINK, ...COSTS, ...BESIDE, ...END_WORDS, 'real', 'estate', 'property', 'P']);
const single = (w) => w.replace(/ies$/, 'y').replace(/(?<=[a-z]{3})s$/, ''), COST_FORMS = new Set([...COST_WORDS].map(single));
const listed = (l, ...more) => l.split(' ').every((w) => more.some((s) => s.has(w)) || COST_WORDS.has(w) || COST_FORMS.has(single(w)) || (w.endsWith('ed') && COST_FORMS.has(w.slice(0, -1))));
/** Beside the parent, those a profit by business can be said to belong to without being a share of somebody. */
const WHOLE = set('common ordinary stock NCI');
const isCost = (row, l) => listed(l) && !speaks(l) && !filedForHolders(row.concept);
/** Interest and dividends the firm itself receives. */
const isReceived = (row, l) => /^us-gaap:(\w*InterestAndDividend\w*|InvestmentIncomeDividend|DividendIncomeOperating)$/.test(row.concept) && /\b(P|interest)\b/.test(l) && l.split(' ').every((w) => /^(interest|dividends?|P|and|net|other|investment|total)$/.test(w));

/** Words by which a row says that it belongs to the comprehensive income. */
const SAYS_SO = /\b(comprehensive|unrealized|translat\w+|currency|currencies|hedg\w+|pensions?|postretirement|retirement|derivatives?|securities|swaps?|actuarial|oci|benefits?|plans?|exchange|reclassif\w+|retained|balance)\b/;
const NO_END = 'end-of-costs-not-on-statement';
/**
 * What speaks against a net income: nothing above it ends the costs, a row from there to earnings per share is of no known kind, or the rows do not add up to it.
 * @param {object[]} rows Rows of the statement with an amount in this column. @param {string} key The column. @param {object} row The row read as the parent's profit.
 * @param {function(number): boolean} near Whether a difference is rounding.
 * @returns {{reason: string, row: object}|null} The reason and the row it lies in, or null where the page proves the figure.
 */
function unproven(rows, key, row, near) {
  const cells = rows.map((r, i) => { const v = r.values[key], l = plain(r.label); return { r, i, v, l, k: kindOf(r, v) }; }), me = cells.find((x) => x.r === row), N = me.v;
  const no = (reason, x) => ({ reason, row: (x || me).r }), profit = (x) => /^(all|holder)$/.test(x.k);
  const first = cells.find((x) => profit(x) && x.v !== 0) || cells.find(profit) || cells.find((x) => x.k === 'common');
  if (!first) return no(NOT_KNOWN);
  const ends = cells.filter((x) => x.i < first.i).map((x) => ({ x, e: endOf(x.r, x.l) })).filter((y) => y.e), tax = ends.filter((y) => y.e === 'tax'), last = (e) => ends.filter((y) => y.e === e).at(-1);
  const from = tax[0] || last('operating') || last('costs');
  if (!from) return no(NO_END);
  // A row above it that is filed as a tax or per share and named after holders contradicts itself, wherever it stands.
  const odd = cells.find((x) => x.i < from.x.i && x.v !== 0 && speaks(x.l) && ((/^us-gaap:(IncomeTax|\w*BeforeIncomeTax)/.test(x.r.concept) && !/\btax|\bbefore\b/.test(x.l)) || (PER_SHARE_CONCEPT.test(x.r.concept) && !x.k)));
  if (odd) return no(NOT_KNOWN, odd);
  // From the end of the costs to the first profit nothing may take a share, and to earnings per share nothing may be unknown.
  const known = (x) => x.v === 0 || (x.k === 'part' && listed(x.l, HOLDERS, WHOLE)) || x.k === 'beside' || (!x.k && (isCost(x.r, x.l) || isReceived(x.r, x.l))), strange = cells.find((x) => x.i > from.x.i && x.i < first.i && !known(x));
  if (strange) return no(NOT_KNOWN, strange);
  const share = cells.find((x) => x.i > first.i && x.k === 'share'), end = share ? share.i : cells.length;
  const block = cells.filter((x) => x.i >= first.i && x.i < end && (x.v !== 0 || x.i === first.i || x.k === 'holder') && !/^(beside|share|part)$/.test(x.k)), unknown = block.find((x) => !x.k) || cells.find((x) => x.i > first.i && x.i < me.i && x.v !== 0 && x.k === 'beside' && !isCost(x.r, x.l.replace(/comprehensive/g, 'P')));
  if (unknown) return no(NOT_KNOWN, unknown);
  // Below the costs a row filed as comprehensive income takes nothing, but then its name has to say so too.
  const hidden = cells.find((x) => x.i > from.x.i && x.i < end && x.v !== 0 && x.k === 'beside' && !/^us-gaap:DividendsCommonStock/.test(x.r.concept) && !SAYS_SO.test(x.l) && !isCost(x.r, x.l));
  if (hidden) return no(NOT_KNOWN, hidden);
  if (!block.includes(me) || !/^(all|holder|common)$/.test(me.k)) return no(NO_SUM);
  // A profit by business of somebody the page does not say to be the parent: together with the other parts it has to be the figure.
  const parts = cells.filter((x) => x.i > first.i && x.i < end && x.v !== 0 && x.k === 'part' && !/Diluted$/.test(x.r.concept)), stray = parts.find((x) => !listed(x.l, HOLDERS) && !someAddUp(parts.filter((y) => y !== x).map((y) => y.v), N - x.v, near));
  if (stray) return no(NO_SUM, stray);
  const of = (k) => block.filter((x) => x.k === k), name = (x) => x.l.replace(/( from| of| included in)? (dis)?continu(ing|ed) operations/, ''), business = (x) => /continu/.test(x.l);
  // The shares of others, each once (AECOM prints them by business and as a whole) and without their own sum.
  const others = of('others').filter((x, i, all) => !all.slice(0, i).some((y) => Math.abs(y.v) === Math.abs(x.v) && name(y) === name(x))), claims = of('claim'), total = (xs) => xs.reduce((s, x) => s + x.v, 0);
  const sum = others.find((x) => !business(x) && others.length > 1 && (others.length > 2 || others.some((y) => y !== x && business(y))) && near(total(others.filter((y) => y !== x)) - x.v)), taken = total(others.filter((x) => x !== sum));
  if (!others.length) { const late = cells.find((x) => x.i > end && x.v !== 0 && x.k === 'others' && !/Comprehensive/.test(x.r.concept)); if (late) return no(NO_SUM, late); }
  // Where the statement prints the profit before tax and the tax, the costs between them and a profit have to lead to it.
  const costs = cells.filter((x) => x.i < first.i && x.v !== 0 && !/^(beside|share)$/.test(x.k) && !(x.k === 'part' && !/discontinued/.test(x.l)) && !/\bbefore\b/.test(x.l));
  const taxed = cells.filter((x) => x.i < first.i && /^us-gaap:(?!Discontinued)\w*BeforeIncomeTax/.test(x.r.concept)).flatMap((b) => cells.filter((t) => t.i > b.i && t.i < first.i && t.r.concept === 'us-gaap:IncomeTaxExpenseBenefit').map((t) => [b, t]));
  const leadTo = (to) => taxed.some(([b, t]) => { const steps = costs.filter((x) => x.i > b.i && x !== t).map((x) => x.v); return [1, -1].some((s) => someAddUp(steps, b.v + s * t.v - to, near) || someAddUp(steps, s * t.v - b.v - to, near)); });
  const all = of('all');
  let whole;
  if (!all.length) {
    // No profit of all is printed: the profit before tax less the tax has to be the figure itself.
    if (others.length || !leadTo(N)) return no(NO_SUM);
    whole = N;
  } else {
    // A second row named only "net income" can be the parent's; then the first has to say that it is the profit of all.
    const leads = (T) => (near(taken) ? near(T.v - N) : [1, -1].some((s) => near(T.v - s * taken - N)) && (me.k !== 'all' || T.r.concept === 'us-gaap:ProfitLoss' || /before|including/.test(T.l)) && T !== me), T = all.find(leads);
    if (!T || (near(taken) && !others.every((x) => near(x.v)))) return no(NO_SUM, others[0]);
    if (taxed.length && first.k === 'all' && !leadTo(first.v)) return no(NO_SUM, first);
    whole = T.v;
  }
  // Every other profit is one of the two, or what printed claims leave of the figure for the common holders. A higher
  // profit that does not say it is only theirs makes the figure the rest after a claim.
  const wrong = block.find((x) => (x.k === 'all' && !near(x.v - N) && !near(x.v - whole)) || (x.k === 'holder' && !near(x.v - N)) || (x.k === 'common' && !near(x.v - N) && ((x.v > N && !OF_COMMON.test(x.l)) || !someAddUp(claims.map((c) => c.v), N - x.v, near))));
  if (wrong) return no(NO_SUM, wrong);
  // A claim above the figure makes it the rest after it; one between it and the very same figure took nothing, or the first one is only the rest printed early.
  const again = claims.find((c) => block.some((x) => x.i > c.i && !/^(others|claim)$/.test(x.k) && x.v === N && !block.some((y) => !/^(others|claim)$/.test(y.k) && !near(y.v - N) && y.i > me.i && y.i < x.i)));
  return again ? no(NO_SUM, again) : null;
}

module.exports = { unproven, kindOf, NO_END };
