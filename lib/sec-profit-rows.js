'use strict';
/**
 * lib/sec-profit-rows.js: the closed list of rows an income statement may print between the profit of all holders and earnings per share (W17 step 2l). Pure.
 *
 * Three blind readings of #274 each found another wording that turned a share of somebody else into the profit of the parent. So the question is turned round:
 * a net income is shown only where every row beside it is one of the kinds below and the rows add up. A row is known by its words: all of them have to be in the
 * vocabulary of one single kind (or in the firm's own name), and the filed concept must not say another. A word nobody has listed, or words of two kinds in one
 * name ("noncontrolling interests and preferred unit distributions"), make the row unknown and the figure empty. The vocabulary is what 1,790 firms print there.
 * Rules and counts: docs/w17/firmenreihen.md.
 */
const set = (s) => new Set(s.split(' '));
/** Words that say nothing about whose profit a row is. P stands for income, loss, earnings and profit in any order, NCI for noncontrolling, SH for stockholders. */
const LINK = set('net P attributable attributed available applicable allocated allocable allocation related to for of the from in on and or less add plus minus deduct consolidated total its our by a an continuing discontinued operations tax taxes income after interest interests share portion respectively gain amounts amount other adjustment adjustments');
const FORMS = set('inc incorporated corp corporation company companies co plc ltd limited sa nv ag se group llc lp trust and of the');
/** What others hold: minorities, also those in named subsidiaries, and the time before a listing. */
const OTHERS = set('NCI redeemable nonredeemable subsidiaries subsidiary joint venture ventures operating partnership partnerships included including minority SH holders expense @ entities entity affiliates funds products real estate investment investments properties property companies company units common unitholders permanent temporary equity holdings group downreit intermediate canada opco llc');
const EARLIER = set('prior predecessor pre ipo initial public offering reorganization merger business combination transactions transaction before corporate period periods @ company SH owners');
/** Claims of the firm's own preferred, participating and other special holders, and what a redemption value takes from the common ones. */
const CLAIMS = set('preferred preference SH stock shares share units unit unitholders holders holder dividend dividends distributions distribution distributed accretion redemption deemed series class convertible cumulative accumulating accumulation mandatorily redeemable participating securities undistributed premium premiums value excess over carrying fair paid declared undeclared accrued accumulated earned cash non mandatory perpetual nonconvertible noncumulative redeemed repurchase restricted unvested nonvested awards discount issuance cost costs general partner partners incentive distribution rights idrs senior junior requirements requirement provision return returns kind pik private yield stockholder @ company basic diluted during period charge charges beneficial conversion feature modification warrant warrants exchange extinguishment including upon retirement conversion amortization redemptions retired ltip down round with rsas rsus nonforfeitable statement impact impacts contribution contributions repurchases unitholder induced');
const HOLDERS = set('@ company parent controlling SH owners registrant holders partners equity subsidiaries trust corporation');
const COMMON = set('common ordinary class stock shares share units unit unitholders holders holder per limited partners outstanding voting nonvoting members idrs fully public basic diluted distribution');
const BESIDE = set('provision change changes net unrealized realized gain gains P and or on in of the to from for cumulative accumulated investments investment securities available sale held maturity marketable foreign currency translation cash flow flows hedge hedges hedging derivative derivatives instruments pension postretirement retirement benefit benefits plan plans other reclassification reclassified relating related tax taxes effect period included arising during amortization prior service cost costs actuarial fair value debt equity a an less add total before after interest rate swap swaps designated qualifying obligation liability funded status credit risk three six nine twelve month months ended year years quarter quarters applicable expense disposed into adjustment adjustments transaction transactions entity intra income january february march april may june july august september october november december respectively');
const COSTS = set('provision benefit expense deferred current equity method affiliate affiliates associated associate associates unconsolidated subsidiary subsidiaries joint venture ventures investee investees results equityholders investment investments entities companies partnership partnerships undistributed extraordinary item items cumulative effect accounting change changes principle principles disposal sale sold gain disposition business businesses component impairment recognized earned credit credits recovery before impairments sales assets asset debt loan extinguishment change changes fair value liability liabilities warrants contingent consideration expenses gains rate effective share nonconsolidated state franchise reit taxable');
/** The names of a figure per share, where the concept does not say it. */
const SHARE = set('net P basic and fully diluted per common ordinary share shares stock class american depositary ads in dollars usd continuing discontinued operations from of');
/** Words a firm goes by alone where they follow "to" or "the": net income attributable to Holdings. */
const IN_NAMES = set('holdings group partners trust');
const VOCABULARY = new Set([...LINK, ...OTHERS, ...EARLIER, ...CLAIMS, ...HOLDERS, ...COMMON, ...BESIDE, ...COSTS, 'loss', 'losses', 'earnings', 'profit', 'profits', 'comprehensive', 'stockholders', 'shareholders', 'shareholder', 'nci', 'increase', 'decrease', 'assets', 'resulting', 'excluding', 'capital']);

const CLAIM = /\b(preferred|preference|participating|unvested|nonvested|restricted|deemed|incentive|general partners?|accretion|redemption)\b/, MINORITY = /\bNCI\b|\bminority\b/, REVALUED = /\b(redemption|accretion|repurchase|change|dividends?)\b/;
const BESIDE_PROFIT = /\b(unrealized|translation|hedg(e|es|ing)|available (for )?sale|pension|postretirement|actuarial|reclassif\w+|foreign currency)\b/;
/** The profit of all holders, or the one profit of a firm without others. */
const ALL = /^(total |consolidated |combined |consolidated and combined )*(net )?P( for the (period|year|quarter)| from above)?( total)?$|^(net )?P (before|including)( portion| allocation| amounts?| net| P| deduction)*( attributable| allocated| applicable)?( to| of| for)?( the)?( redeemable| nonredeemable)?( and)?( redeemable| nonredeemable)? NCI( interests?)?( and( redeemable| nonredeemable)? NCI( interests?)?| (in|of) (consolidated )?subsidiaries)?( and temporary equity holders)?( total)?$|^net (increase |decrease )+in (net assets|SH equity|partners capital)( resulting)? from operations$|^(net )?P (of (the group|consolidated and affiliated companies)|including( the)? controlling interests?|(attributable to )?(the )?(parent|controlling) and NCI interests)$/;
/** A minority interest in a named subsidiary; the name may be any, as nothing of the parent can follow without a joining word. */
const IN_SUBSIDIARY = /^(less |add |plus )?(net )?(P )?(attributable |allocated )?(to )?(the )?((non)?redeemable )?NCI interests? (in|of) (?!.*\b(and|plus|or|common|class|series|predecessor|prior|preferred)\b)/;
const COMPREHENSIVE = /ComprehensiveIncome|ComprehensiveLoss|^Oci|^OCI|AOCI|Aoci|Unrealized\w*(Hedg|Securities|Derivative)|UnrealizedGainLossOn(Derivatives|Investments)|AvailableForSaleUnrealized|SecuritiesUnrealizedGainLoss/;
const PER_SHARE_CONCEPT = /PerShare|PerUnit|PerBasic|PerDiluted|PerOutstanding|PerLimitedPartnershipUnit|PerAmerican|WeightedAverage|SharesOutstanding|NumberOf\w*Shares/;
/** The filed concepts under which each kind really occurs; another concept contradicts the name. A concept of the firm's own says nothing. */
const FILED_AS = {
  all: /^(ProfitLoss|NetIncomeLoss|IncomeLossFromContinuingOperations|IncomeLoss(FromContinuingOperations)?IncludingPortionAttributableToNoncontrollingInterest|NetIncomeLossIncludingPortionAttributableToNonredeemableNoncontrollingInterest|NetIncomeLossAvailableToCommonStockholders(Basic|Diluted)|ComprehensiveIncomeNetOfTax(IncludingPortionAttributableToNoncontrollingInterest)?)$/,
  parent: /^(ProfitLoss|NetIncomeLoss|IncomeLossAttributableToParent|IncomeLossFromContinuingOperations|NetIncomeLossAvailableToCommonStockholders(Basic|Diluted))$/,
  common: /^(ProfitLoss|NetIncomeLoss|IncomeLossFromContinuingOperations|NetIncomeLossAvailableToCommonStockholders(Basic|Diluted)|NetIncomeLossAllocatedToLimitedPartners|NetIncomeLossFromContinuingOperationsAvailableToCommonShareholders(Basic|Diluted))$/,
  others: /Noncontrolling|MinorityInterest|^NetIncomeLoss$/,
  claim: /Preferred|Participating|Restricted|Dividends|TemporaryEquity|GeneralPartner|Redemption|Undistributed|DownRound|NetIncomeLossAvailable|MinorityInterestChange|Noncontrolling/,
};

const flat = (s) => s.replace(/([a-z])(?=[A-Z][a-z])/g, '$1 ').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\((see )?notes?( ?([0-9]+|[a-z]|and)\b,?| ?\([a-z0-9]\)| ?&)+\)|\((in )?(us|u\.s\.)? ?(dollars|thousands|millions)[^)]*\)|\(related part(y|ies)\)/g, ' ').replace(/\bcont ops\b/g, 'continuing operations').replace(/\bdisc ops\b/g, 'discontinued operations').replace(/(operations|inc|stockholders|shareholders|stock|shares?)(net|basic|diluted)\b/g, '$1 $2').replace(/['’]s\b/g, '').replace(/['’]/g, '').replace(/\b([a-z])\.(?=[a-z]\b)/g, '$1').replace(/\binc\.s\b/g, 'inc').replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = (s) => flat(s).split(' ').filter(Boolean), bare = (w) => w.replace(/s$/, '');
/** Legal forms, as names and labels shorten them. */
const SHORT = { corporation: 'corp', company: 'co', companies: 'cos', incorporated: 'inc', limited: 'ltd' }, short = (w) => SHORT[w] || w;

/** The names a firm's rows can use for it. @param {object|null} subs SEC submissions file. @returns {string[]} */
const namesOf = (subs) => [subs?.name, ...(subs?.formerNames || []).map((f) => f.name), ...(subs?.tickers || [])].filter(Boolean);

/**
 * Finds the firm's own name in a label: written out, begun, joined (OpenText), its initials (JCI) or its ticker.
 * @param {string[]} names Company name, former names and tickers of the SEC. @returns {function(string[]): string[]} The words of a label with '@' in the place of the name.
 */
function ownName(names) {
  const known = new Set(), begun = [], forms = new Set((names || []).flatMap(tokens));
  for (const n of names || []) {
    const all = tokens(String(n).replace(/\/.*$/, '')), core = all.filter((w) => !FORMS.has(w));
    for (const l of [all, core]) { let run = ''; for (const w of l) known.add(bare(run += short(w))); const initials = l.map((w) => w[0]).join(''); for (let k = 2; k <= initials.length; k++) known.add(initials.slice(0, k)); }
    begun.push(core.join('')); // VirBio
    for (const w of core) known.add(bare(w));
    for (const m of flat(String(n)).match(/\b[a-z]( [a-z]\b)+/g) || []) known.add(m.replace(/ /g, '')); // FULLER H B CO
  }
  const starts = (run, from) => run.length > 4 && begun.some((n) => n.startsWith(run)) && !from.every((w) => VOCABULARY.has(w));
  return (words) => {
    const out = [];
    for (let i = 0; i < words.length;) {
      let end = 0, run = '';
      for (let j = i; j < words.length && j < i + 9; j++) if ((known.has(bare(run += short(words[j]))) || starts(run, words.slice(i, j + 1))) && (j > i || (!VOCABULARY.has(words[i]) && !(words[i].length === 1 && /^(class|series|and)$/.test(words[i - 1] || ''))) || (IN_NAMES.has(words[i]) && /^(to|the)$/.test(words[i - 1] || '')))) end = j + 1;
      if (!end) { out.push(words[i++]); continue; }
      if (out[out.length - 1] !== '@') out.push('@');
      // The partnership or LLC of the same name below a corporation is somebody else (Digital Realty Trust, L.P.), so that word stays.
      for (i = end; i < words.length && FORMS.has(words[i]) && (forms.has(words[i]) || !/^(llc|lp)$/.test(words[i])) && !(/^(and|of|the)$/.test(words[i]) && !FORMS.has(words[i + 1]));) i++;
    }
    return out;
  };
}

/** A label in the words of the lists above. */
function plain(label, own) {
  const words = own(tokens(label.replace(/\bnon-?\s?controlling\b/gi, 'nci').replace(/\bnon-(redeemable|voting|vested|convertible)/gi, 'non$1'))).filter((w) => w !== 's' && !/^\d+$/.test(w));
  return words.map((w) => (w === 'nci' ? 'NCI' : /^(stock|share)(holder|owner)s?$/.test(w) ? 'SH' : w)).join(' ').replace(/\b(stock|share) holders?\b/g, 'SH').replace(/\b(income|loss|losses|earnings|profit|profits)( (or )?(income|loss|losses|earnings|profit|profits))*\b/g, 'P').replace(/\b(class|series)( (and|[a-z0-9]{1,2}))+\b/g, '$1').replace(/^@ (?=(net )?P\b)/, '').replace(/\brestricted (?=(cash|investments?)\b)/g, '');
}

/**
 * What a row is: 'all', 'parent' and 'common' are profits (of all holders, of the parent, of its common holders), 'others' and 'claim' what is taken from them, 'part' a
 * profit by business, 'beside' comprehensive income, 'share' a figure per share or a count; null when it is on no list.
 */
function kindOf(row, own) {
  const id = row.concept.replace(/^us-gaap:/, ''), filed = row.concept.startsWith('us-gaap:') ? id : null;
  if (PER_SHARE_CONCEPT.test(id)) return 'share';
  // One amount for the net and the comprehensive income: the firm has no other comprehensive income, and the row is judged as the net one.
  const l = plain(row.label, own).replace(/^((?:total |consolidated )*)(net )?P and (other )?comprehensive P\b/, '$1net P'), only = (...lists) => l.split(' ').every((w) => LINK.has(w) || lists.some((s) => s.has(w)));
  if (/\bper\b.*\b(share|ads)\b/.test(l) && !filed && l.split(' ').every((w) => SHARE.has(w))) return 'share';
  const kind = (() => {
    // What is left in the firm at the end of the year follows the profit in some statements (National Fuel Gas) and is nobody's share of it.
    if (/RetainedEarnings|^DividendsCommonStock/.test(id)) return CLAIM.test(l) || MINORITY.test(l) || HOLDER.test(l) ? null : 'beside';
    if (ALL.test(l)) return 'all';
    if (/\b(net of( \w+)* amounts|including( \w+)*) attributable to NCI/.test(l) && /^(net )?P from (dis)?continu(ing|ed) operations\b/.test(l)) return 'part';
    if (/comprehensive/.test(l)) return CLAIM.test(l) || /predecessor|prior/.test(l) ? null : 'beside';
    if ((COMPREHENSIVE.test(id) && !/^(total |consolidated )*net P\b(?! gain on\b)/.test(l) && !(MINORITY.test(l) && /Noncontrolling/.test(id))) || (BESIDE_PROFIT.test(l) && l.split(' ').every((w) => BESIDE.has(w)))) return CLAIM.test(l) || MINORITY.test(l) || /predecessor|prior to/.test(l) ? null : 'beside';
    if (/\badjustments?\b/.test(l) && /\bP\b/.test(l) && !MINORITY.test(l) && !CLAIM.test(l)) return null;
    if (/^(basic|diluted|basic and diluted)$/.test(l)) return /Available|^NetIncomeLoss$/.test(id) ? 'common' : null;
    if (/\bpre tax(es)?\b/.test(l) || (/\b(before|excluding)\b/.test(l) && !/before.*\b(ipo|offering|merger|reorganization|combination)/.test(l))) return null;
    if (/\b(predecessor|prior|pre|before)\b/.test(l)) return !MINORITY.test(l) && !CLAIM.test(l) && only(EARLIER, set('llc lp')) ? 'others' : null;
    if (MINORITY.test(l) && REVALUED.test(l)) return !/attributable to and|\b(preferred|preference|participating)\b/.test(l) && only(OTHERS, CLAIMS, set('change')) ? 'claim' : null;
    if (MINORITY.test(l) && /\badjustments?\b/.test(l) && !/\bP\b/.test(l)) return null; // to their redemption value, or their share itself
    if (MINORITY.test(l)) return !CLAIM.test(l) && !/\b(common|ordinary) (SH|stock|shares?)\b/.test(l) && ((only(OTHERS) && !/@.*(NCI|minority)/.test(l)) || IN_SUBSIDIARY.test(l)) ? 'others' : null;
    if (CLAIM.test(l)) return (only(CLAIMS) || (/\bchange in redemption value\b/.test(l) && only(CLAIMS, set('change')))) ? 'claim' : null;
    if (/^((other )?consolidated subsidiaries|operating partnership|limited partners interests in consolidated partnerships|exchangeable operating partnership units)$/.test(l)) return /Noncontrolling|Subsidiar/.test(id) ? 'others' : null;
    if (/\b(continuing|discontinued)\b/.test(l)) return only(HOLDERS, COMMON) || (/\bdiscontinued\b/.test(l) && only(COSTS)) ? 'part' : null;
    if (/^owners of (the company|@)$/.test(l)) return 'parent';
    if (/\b(P|to|the)( to)? other\b/.test(l)) return null; // other owners are not the parent's
    if (/\bP\b/.test(l) && only(HOLDERS) && /@|\b(company|parent|controlling|SH|owners|registrant|corporation|partners)\b/.test(l)) return 'parent';
    if (/\bP\b/.test(l) && only(HOLDERS, COMMON) && /\b(common|ordinary|class|units?|unitholders|limited partners|shares?|basic|diluted|distribution)\b/.test(l)) return 'common';
    if (/^(limited partners?|unitholders)( interests?)?( in (net )?P)?$/.test(l)) return 'common';
    if (/^(controlling interests?|equity holders of @)$/.test(l)) return 'parent';
    return null;
  })();
  if (kind === 'all' && filed && !FILED_AS.all.test(filed) && COMPREHENSIVE.test(filed)) return 'beside';
  if (kind === 'claim' && !MINORITY.test(l) && /Noncontrolling|MinorityInterest/.test(filed)) return null; // named after preferred holders and filed as the share of a minority
  return !kind || !filed || !FILED_AS[kind] || FILED_AS[kind].test(filed) ? kind : null;
}

/** Whether some of the amounts, at least so many and each with either sign, add up to a step. */
function someAddUp(parts, step, near, least = 1) {
  const run = (i, left, used) => (i === parts.length ? used >= least && near(left) : run(i + 1, left, used) || run(i + 1, left - parts[i], used + 1) || run(i + 1, left + parts[i], used + 1));
  return parts.length <= 9 && run(0, step, 0);
}
/** Whether all amounts together come to a step; only one that is the sum of two or more others may be left out. */
function addUp(parts, step, near) {
  if (someAddUp(parts, step, near, parts.length)) return true;
  return parts.some((p, i) => { const rest = parts.filter((_, j) => j !== i); return rest.length > 1 && someAddUp(rest, p, near, 2) && addUp(rest, step, near); });
}

const READERS = new WeakMap();
/** The two questions about the rows of one firm, each label read once. @param {string[]} names See ownName; the same list gives the same reader. */
function rowReader(names) {
  if (!READERS.has(names)) READERS.set(names, newReader(names));
  return READERS.get(names);
}
function newReader(names) {
  const own = ownName(names), labels = new Map(), kinds = new Map(), once = (memo, id, make) => { if (!memo.has(id)) memo.set(id, make()); return memo.get(id); };
  return { plain: (row) => once(labels, row.label, () => plain(row.label, own)), kind: (row) => once(kinds, row.concept + ' ' + row.label, () => kindOf(row, own)) };
}

const NOT_KNOWN = 'row-beside-net-income-not-known', NO_SUM = 'net-income-does-not-add-up';
const COST_ROW = /BeforeIncomeTax|^us-gaap:(IncomeTaxExpenseBenefit|OperatingIncomeLoss)$/;
/** Costs and results of others above the profit, known by their filed concept too, if the name speaks of no holders. */
const COST_FILED = /^us-gaap:(IncomeLossFromEquityMethodInvestments|IncomeLossFromDiscontinuedOperations|DiscontinuedOperation|IncomeTax|DeferredIncomeTax|ExtraordinaryItem|CumulativeEffect|IncomeLossFromContinuingOperations|AccretionAmortizationOfDiscountsAndPremiums|Gains?Loss|Gain|Interest|InvestmentIncome|\w*Impairment|FairValueAdjustment|OtherNon)/, HOLDER = /\b(SH|\w*holders?|partners?|members?|owners?|series|class|predecessor|prior|ipo)\b/;
/** Above the profit of all only a row that speaks of holders can be a share of somebody. The changed value of such shares is a cost. */
const speaks = (row, read) => { const l = read.plain(row); return (CLAIM.test(l) || MINORITY.test(l) || HOLDER.test(l) || /\b(dividends?|distributions?|attributable|allocat\w+)\b/.test(l)) && !COST_FILED.test(row.concept) && !/\b(fair value|liabilit(y|ies)|interest expense)\b/.test(l); };
const isCost = (row, read) => { const l = read.plain(row); return !CLAIM.test(l) && !MINORITY.test(l) && !HOLDER.test(l) && (COST_FILED.test(row.concept) || l.split(' ').every((w) => LINK.has(w) || COSTS.has(w))); };
/**
 * What speaks against a net income: a row on no list between the last cost row and earnings per share, or rows that do not lead from the profit of all to it.
 * @param {object[]} rows Rows of the statement with an amount in this column. @param {string} key The column. @param {object} row The row read as the parent's profit.
 * @param {function(number): boolean} near Whether a difference is rounding. @param {object} read See rowReader.
 * @returns {{reason: string, row: object}|null} The reason and the row it lies in, or null where the page prints nothing beside the figure or all of it is known and adds up.
 */
function doubt(rows, key, row, near, read) {
  const at = rows.indexOf(row), v = row.values[key], going = (r) => /IncomeLossFromContinuingOperations/.test(r.concept), whole = rows.some((r) => read.kind(r) === 'all' && !going(r));
  // Beside a basic amount the diluted one adds back what a conversion would save (Coinbase): part of the earnings per share, and no profit of anybody.
  const basic = rows.some((r) => /StockholdersBasic$/.test(r.concept) && read.kind(r) === 'common'), diluted = (r) => basic && /StockholdersDiluted$/.test(r.concept) && /\bdiluted\b/i.test(r.label);
  const kinds = rows.map((r) => (diluted(r) ? 'beside' : whole && going(r) && read.kind(r) === 'all' ? 'part' : read.kind(r))), stands = (zero) => rows.findIndex((r, i) => i <= at && kinds[i] === 'all' && (zero || r.values[key] !== 0)), top = stands(false) < 0 ? stands(true) : stands(false), first = top < 0 ? at : top;
  const share = kinds.findIndex((k, i) => i > at && k === 'share'), end = share < 0 ? rows.length : share, cost = rows.findLastIndex((r, i) => i < first && COST_ROW.test(r.concept));
  const seen = rows.map((r, i) => ({ r, i, v: r.values[key], k: kinds[i] })).filter((x) => x.i !== at && (x.v !== 0 || x.i === top) && x.i > (cost < 0 ? first - 1 : cost) && x.i < end && x.k !== 'share' && x.k !== 'beside' && !(x.i > at && x.k === 'others' && /Comprehensive/.test(x.r.concept))); // below the profit such a row is a share of the comprehensive income (Martin Marietta)
  const strange = seen.find((x) => !x.k && !(x.i < first && (top < 0 ? isCost(x.r, read) : !speaks(x.r, read))));
  if (strange) return { reason: NOT_KNOWN, row: strange.r };
  const beside = seen.filter((x) => x.i >= first), mine = kinds[at];
  if (!beside.length) return null;
  if (!/^(all|parent|common)$/.test(mine)) return { reason: NOT_KNOWN, row };
  const name = (r) => read.plain(r).replace(/( from| of)? (dis)?continu(ing|ed) operations/, ''); // the share of others, once by business and once as a whole (AECOM)
  const no = (r) => ({ reason: NO_SUM, row: r }), of = (k) => beside.filter((x) => x.k === k), amounts = (xs) => xs.map((x) => x.v);
  // The parent's profit can stand first and the way to it below (Energy Fuels, BellRing).
  const all = of('all').find((x) => (top === at ? mine === 'all' && x.r.concept === 'us-gaap:ProfitLoss' && x.v !== v : x.i === top)) || null, others = of('others').filter((x, i, l) => !l.slice(0, i).some((y) => Math.abs(y.v) === Math.abs(x.v) && name(y.r) === name(x.r))), claims = of('claim');
  // The profit of all is the parent's only where nobody else has a share, even when it is printed once more below those shares (Galaxy Digital).
  const sum = all ? all.v : mine === 'all' ? v : null, silent = !others.length && !claims.length; // silent: two profits and no row between them, the second named after the parent
  if (mine === 'all' && sum === v && !near(others.reduce((n, x) => n + Math.abs(x.v), 0))) return no(others[0].r);
  if (others.length ? sum === null || !addUp(amounts(others), sum - v, near) : all && !near(sum - v) && !(silent && mine === 'parent')) return no(others.length ? others[0].r : row);
  // Of the rows printed above it none may be left over: with a claim there it is the rest after it, or the page contradicts itself.
  const before = claims.find((x) => x.i < at);
  if (before) return no(before.r);
  // A claim that stands between the figure and the very same figure took nothing from it, or the first one is only the rest printed early.
  const profit = (x) => /^(all|parent|common)$/.test(x.k), again = claims.find((c) => c.i > at && beside.some((x) => profit(x) && x.v === v && x.i > c.i && !beside.some((y) => profit(y) && y.v !== v && y.i > at && y.i < x.i)));
  if (again) return no(again.r);
  // Every other profit is one of these two, or what the claims leave of the shown one. A higher one beside a claim makes this one the rest after it. What is left for the common holders says nothing against a profit named after the parent.
  const odd = beside.find((x) => profit(x) && !(x.k === 'all' && all && near(all.v - x.v)) && !near(v - x.v) && !(x.k === 'common' && mine === 'parent') && ((x.v > v && !(x.k === 'common' && mine !== 'common')) || !someAddUp(amounts(claims), v - x.v, near)));
  return odd ? no(odd.r) : null;
}

/** The lists are read by the second gate too (lib/sec-profit-sum.js). */
const LISTS = { set, LINK, OTHERS, CLAIMS, HOLDERS, COMMON, BESIDE, COSTS, SHARE, MINORITY, REVALUED, BESIDE_PROFIT, ALL, IN_SUBSIDIARY, COMPREHENSIVE, PER_SHARE_CONCEPT };
module.exports = { namesOf, rowReader, doubt, NOT_KNOWN, NO_SUM, LISTS };
