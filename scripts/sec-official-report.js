'use strict';
/**
 * scripts/sec-official-report.js: official SEC statements of all US board listings (W17 step 4/4a, shadow).
 *
 * Reads companyfacts and submissions from disk, writes the official store and a report, and changes nothing else. Today's
 * snapshot values are read only to describe the difference; they never reach lib/sec-official-statements.js.
 *
 *   node scripts/sec-official-report.js --sec <dir with facts/, subs/, ciks.json> --universe <filter/universum.json>
 *     --snapshots <dir> --as-of YYYY-MM-DD --print <output of scripts/sec-statement-sets.js> [--instances <cache of scripts/sec-instance-fetch.js>] [--predecessors <dir with facts/, subs/, print/ of old registrants>] [--out outputs/sec-official] [--workers 3]
 *
 * --predecessors joins a registrant with the one it followed, where configs/registrant-changes.json names the pair and the filed figures agree
 * (lib/sec-registrant-join.js). Without it nothing is joined.
 *
 * Output: <out>/statements.ndjson.gz (one line per firm), <out>/report.json, <out>/listings.json (one row per listing),
 * <out>/pruefliste.csv (what an independent reader checks against the printed filings).
 * Exit 0 when every firm could be read, 1 when one could not, the printed statements of a newest report are missing, or too many of them lack a filed amount, 2 on wrong arguments.
 */
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { officialStatements, filedStatements, newestReports, REVENUE_ORDER, OTHER_TOTALS } = require('../lib/sec-official-statements.js');
const { yearPairs } = require('../lib/sec-long-years.js');
const { statementPages, ownConcepts, readPage } = require('../lib/sec-statement-page.js');
const { statedAccuracy, accuracyOf, withAccuracy } = require('../lib/sec-stated-accuracy.js');
const { withRevenueBeforeHedging } = require('../lib/sec-hedge-revenue.js');
const { fromPage, keyOf } = require('../lib/sec-printed-lines.js');
const { quarterProof } = require('../lib/sec-quarter-proof.js');
const { registrantHistory } = require('../lib/sec-registrant-history.js');
const { withdrawnStatements } = require('../lib/sec-withdrawn-statements.js');
const { checkedChanges } = require('../lib/official-registrant.js');
const { readChange, reportsAlone, joinFacts, joinFilings, joinWithdrawn, markRegistrant } = require('../lib/sec-registrant-join.js');
const { pitSingleQuarters } = require('../lib/sec-single-quarters.js');
const { readInstance, withInstances } = require('../lib/sec-xbrl-instance.js');
const { inStartList } = require('../lib/us-start-list.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');

const TOL = 0.01, DAY = 86400000, SET_QUARTERS = 8;
// Yahoo moves a filed period end to a month end; a quarter lies 91 days from the next, so 20 days cannot mix two.
const END_TOL = 20;
const FAR = 0.25; // share of the larger figure from which an older quarter counts as far apart
const CLEARED = require('../configs/sec-registrant-cleared.json').entries, WITHDRAWN = require('../configs/sec-withdrawn-periods.json').entries, READINGS = require('../configs/sec-line-readings.json').entries;
const SPLITS = require('../configs/sec-splits.json').entries;
const CHANGES = checkedChanges(require('../configs/registrant-changes.json'));
const has = (c) => !!c && c.value !== null && c.value !== undefined;
const dist = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
const close = (a, b) => Math.abs(a - b) <= TOL * Math.max(Math.abs(a), Math.abs(b));

/** Fields compared with today's snapshot: official line, vendor series and the series that carries its period ends. */
const QUARTER_FIELDS = [
  ['revenue', 'revenueQ', 'revenueQEnds'], ['grossProfit', 'grossProfitQ', 'grossProfitQEnds'], ['operatingIncome', 'opIncQ', 'opIncQEnds'],
  ['netIncome', 'netIncomeQ', 'revenueQEnds']]; // netIncomeQ has no ends of its own yet (step 1), so its period is that of revenueQ
/** Year and balance lines: official name, vendor series, sign of the vendor series (it books payments as negative). */
const YEAR_FIELDS = [
  ['revenue', 'annualRev', 1], ['grossProfit', 'annualGP', 1], ['operatingIncome', 'annualOpInc', 1], ['netIncome', 'annualNetIncome', 1], ['operatingCashFlow', 'annualOCF', 1], ['capex', 'annualCapex', -1],
  ['freeCashFlow', 'annualFCF', 1], ['depreciationAmortization', 'annualDepreciation', 1], ['shareBasedCompensation', 'annualSBC', 1], ['researchDevelopment', 'annualRnD', 1], ['sellingGeneralAdministrative', 'annualSGA', 1],
  ['repurchases', 'annualRepurchase', -1], ['dividendsPaid', 'annualDividendsPaid', -1], ['dilutedShares', 'annualShares', 1]];
const BALANCE_FIELDS = [['cash', 'totalCash'], ['assets', 'totalAssets'], ['currentAssets', 'currentAssets'], ['currentLiabilities', 'currentLiabilities'], ['liabilities', 'totalLiabilities'], ['equity', 'totalEquity'],
  ['receivables', 'accountsReceivable'], ['netPPE', 'netPPE']];
const num = (x) => (Number.isFinite(x) ? x : Number.isFinite(x?.value) ? x.value : null);

/** Newest vendor value of a series with its period end. */
function vendorNewest(group, key, endsKey) {
  const v = group?.[key], ends = group?.[endsKey];
  if (!Array.isArray(v) || !v.length || num(v[0]) === null) return null;
  return { value: num(v[0]), end: (ends?.[0] || '').slice(0, 10) || null };
}

/** Today's value against the official one: same period first, then size. */
function compare(cell, officialEnd, today) {
  if (!has(cell)) return { state: today ? 'official-empty' : 'both-empty' };
  if (!today) return { state: 'no-value-today' };
  if (!today.end) return { state: 'period-today-unknown' };
  if (dist(today.end, officialEnd) > END_TOL) return { state: today.end < officialEnd ? 'official-newer' : 'today-newer', today: today.value, todayEnd: today.end };
  return { state: close(cell.value, today.value) ? 'within' : 'outside', today: today.value, todayEnd: today.end };
}

/** Why an official quarter and today's value differ, judged only by what the filings themselves contain. */
function explain(companyfacts, cell, today, asOf, meta) {
  if (meta.fx) return 'currency-converted-today';
  if (today === 0) return 'zero-today';
  if (close(-today, cell.value)) return 'sign';
  for (const f of [1000, 1e6, 0.001, 1e-6]) if (close(today * f, cell.value)) return 'scale';
  const gaap = companyfacts.facts['us-gaap'] || {}, hits = [];
  const own = (gaap[cell.concept]?.units?.[cell.unit] || []);
  if (own.some((f) => f.start && dist(f.start, cell.start) <= 3 && dist(f.end, cell.end) <= 3 && close(f.val, today))) return 'other-version-of-the-same-line';
  for (const [concept, node] of Object.entries(gaap)) {
    if (concept === cell.concept || /ProForma/.test(concept)) continue;
    const rows = (node.units?.[cell.unit] || []).filter((f) => f.start && f.end <= cell.end.replace(/.$/, '9') && dist(f.end, cell.end) < 420);
    if (!rows.some((f) => dist(f.end, cell.end) <= 3)) continue;
    const q = pitSingleQuarters(rows, { asOf }).find((x) => dist(x.end, cell.end) <= 3);
    if (q && close(q.val, today)) hits.push(concept);
  }
  if (!hits.length) return 'unexplained';
  const rank = [...REVENUE_ORDER, ...OTHER_TOTALS, 'ProfitLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic'];
  hits.sort((a, b) => (rank.indexOf(a) + 1 || 99) - (rank.indexOf(b) + 1 || 99));
  return 'other-line:' + hits[0];
}

const GAIN_LINES = [['derivatives', /Derivative|Hedg|CommodityContracts/], ['investments', /InvestmentIncomeNet|GainLossOnInvestments|InvestmentGainsLosses|PrincipalTransactions|SecuritiesRealizedGainLoss|IncomeLossFromEquityMethodInvestments|GainLossOnSecurities/]];
const CONTRACTS = [REVENUE_ORDER[0], REVENUE_ORDER[2]];
const COSTS = ['CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold', 'CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization'];

/**
 * Counts for the open method questions, from the newest filing alone; nothing here changes a figure.
 * gains: the total is not contract revenue, and the filing names a derivative or investment result above 5 % of it. Whether that
 * line is part of the total is shown only where contract revenue plus the line gives the total.
 */
function questions(facts, official) {
  const q = official.quarters?.[0], out = {};
  if (!q || !facts) return out;
  const gaap = facts.facts['us-gaap'] || {}, unit = official.currency;
  const same = (a, b) => Math.abs(a - b) <= 0.002 * Math.max(Math.abs(a), Math.abs(b));
  const at = (concept, cell) => (gaap[concept]?.units?.[unit] || []).find((f) => f.accn === cell.accn && f.start === cell.start && f.end === cell.end)?.val;
  const behind = (c) => (c.parts ? { ...c.parts[0], value: c.parts[0].val } : c);
  if (has(q.revenue)) {
    const cell = behind(q.revenue), total = cell.value;
    if (!CONTRACTS.includes(q.revenue.concept) && total !== 0) for (const [kind, re] of GAIN_LINES) {
      const lines = Object.keys(gaap).filter((c) => re.test(c) && !/OtherComprehensive|Tax|Asset|Liabilit|Notional|Reclassif/.test(c)).map((c) => [c, at(c, cell)]).filter(([, v]) => Number.isFinite(v) && Math.abs(v) > 0.05 * Math.abs(total));
      if (!lines.length) continue;
      const contract = CONTRACTS.map((c) => at(c, cell)).find(Number.isFinite), adds = contract !== undefined && lines.find(([, v]) => same(contract + v, total));
      out.gains = { kind, total, contract: contract ?? null, lines: Object.fromEntries((adds ? [adds] : lines).slice(0, 4)),
        clean: adds ? 'contract-revenue-plus-line-is-the-total' : contract !== undefined ? 'contract-revenue-filed-but-other-parts-beside' : 'only-total-minus-line-membership-not-shown' };
      break;
    }
    const cost = COSTS.find((c) => Number.isFinite(at(c, cell)));
    if (q.grossProfit.reason === 'not-in-filing') out.grossProfit = cost ? 'cost-line-filed:' + cost : 'no-cost-line';
  }
  if (q.netIncome.reason === 'only-other-concept:ProfitLoss') {
    const accn = official.newest.accn, filed = (c) => (gaap[c]?.units?.[unit] || []).some((f) => f.accn === accn && f.val !== 0);
    out.netIncome = ['NetIncomeLossAttributableToNoncontrollingInterest', 'MinorityInterest', 'RedeemableNoncontrollingInterestEquityCarryingAmount', 'IncomeLossAttributableToNoncontrollingInterest'].some(filed) ? 'minorities-in-the-filing' : 'no-minority-line-in-the-filing';
  }
  const g = official.derived?.growthYoY;
  if (has(g) && g.uncertainty) out.growth = Math.abs(g.value) < 3 * g.uncertainty ? 'growth-below-three-times-its-rounding' : 'growth-with-rounding';
  return out;
}

function readGz(file) { return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')); }

/**
 * The filings of a firm that companyfacts leaves out and that were fetched as XBRL instances. The day and the period of a file stand in the note beside it. A file
 * without its note is an error that names it, never a file less: the firm would keep older figures, or empty ones, for a reason that is not true. The build stops
 * there; the daily collecting (lib/official-store-inputs.js) puts the firm on the open list with this text and goes on with the others.
 */
function cachedInstances(dir, cik) {
  const folder = dir && path.join(dir, cik);
  if (!folder || !fs.existsSync(folder)) return [];
  const names = fs.readdirSync(folder), bare = names.filter((n) => n.endsWith('.xml.gz') && !names.includes(n.replace(/\.xml\.gz$/, '.json'))).sort();
  if (bare.length) throw new Error('own XBRL file without its note, not read: ' + bare.map((n) => cik + '/' + n).join(', '));
  return names.filter((n) => n.endsWith('.json')).sort().map((n) => {
    const filing = JSON.parse(fs.readFileSync(path.join(folder, n), 'utf8'));
    return { accn: filing.accn, filed: filing.filed, reportDate: filing.reportDate, ...readInstance(zlib.gunzipSync(fs.readFileSync(path.join(folder, filing.accn + '.xml.gz'))).toString('utf8'), filing) };
  });
}

/** What SEC's data sets hold of one firm's printed statements: accn -> statements (scripts/sec-statement-sets.js). */
function printedSets(dir, cik) {
  const folder = path.join(dir, cik);
  if (!fs.existsSync(dir)) throw new Error('[sec-report] no printed statements under ' + path.basename(dir));
  return fs.existsSync(folder) ? Object.assign({}, ...fs.readdirSync(folder).filter((n) => n.endsWith('.json.gz')).sort().map((n) => readGz(path.join(folder, n)))) : {};
}

/**
 * The statements of a data set with what the stored income page divides. A filing without a folder says nothing. Where the folder is there but its list or
 * an income page is missing or cannot be read, the statements are marked with the page: no gross profit is calculated for the firm, the set itself is whole.
 */
function withParts(statements, text) {
  const income = (more) => statements.map((x) => (/^(income|comprehensive)$/.test(x.kind) ? { ...x, ...more } : x));
  let page = 'FilingSummary.xml';
  try {
    const names = statementPages(text(page)).income;
    if (!names.length) throw new Error('no income statement listed');
    const divided = names.flatMap((n) => { page = n; return fromPage(readPage(text(n)), 'income').divided || []; });
    return divided.length ? income({ divided }) : statements;
  } catch (e) { return income({ partsNotRead: { page, why: e.message } }); }
}

/**
 * The printed statements of every filing with figures: from SEC's data sets, and from its pages for the filings the sets do not hold yet
 * (scripts/sec-statement-fetch.js). The sets leave out what a filer divides by product; where the page is on disk too, its parts are added. A filing in neither is absent here and its lines stay empty as 'statement-not-read'; a filing that was
 * fetched in part is an error of the run, because its missing page would look like a missing line.
 * @param {{sec: string, print: string, asOf: string}} opt Folders and day. @param {string} cik Ten digits. @param {object} facts companyfacts. @param {object[]} withdrawn Withdrawn statements.
 * @returns {Object<string, object[]>} accn -> statements.
 */
function printedStatements(opt, cik, facts, withdrawn, oldCik) {
  const prints = {}, sets = { ...(oldCik && printedSets(path.join(opt.predecessors, 'print'), oldCik)), ...printedSets(opt.print, cik) };
  const taken = new Set(newestReports(facts, { asOf: opt.asOf, withdrawn }).all.map((d) => d.accn));
  for (const doc of newestReports(facts, { asOf: opt.asOf }).all) {
    if (sets[doc.accn]) prints[doc.accn] = sets[doc.accn];
    if (!taken.has(doc.accn)) continue;   // a withdrawn filing gives no figure; from the sets it shows what a whole sheet has
    const own = path.join(opt.sec, 'face', cik, doc.accn), dir = oldCik && !fs.existsSync(own) ? path.join(opt.predecessors, 'face', oldCik, doc.accn) : own, file = (name) => path.join(dir, name + '.gz');
    if (!fs.existsSync(dir)) continue;
    const text = (name) => { if (!fs.existsSync(file(name))) throw new Error('[sec-report] page missing: ' + doc.accn + ' ' + name); return zlib.gunzipSync(fs.readFileSync(file(name))).toString('utf8'); };
    if (sets[doc.accn]) { prints[doc.accn] = withParts(prints[doc.accn], text); continue; }
    const found = statementPages(text('FilingSummary.xml'));
    // The place on the page goes along: the evidence for the newest quarter names it (lib/sec-quarter-proof.js). A statement of the data sets has none.
    const read = (kind) => found[kind].map((n) => { const page = readPage(text(n)); return { ...fromPage(page, kind), page: { name: n, unit: page.unit, currency: page.currency } }; });
    // A list that names no income statement (or holds an error text) is a page not read: it stands as an income statement without rows, marked like those of withParts.
    const unlisted = found.income.length ? [] : [{ kind: 'income', rows: [], partsNotRead: { page: 'FilingSummary.xml', why: 'no income statement listed' } }];
    prints[doc.accn] = ownConcepts([...unlisted, ...['income', 'cash', 'balance'].flatMap(read)]);
  }
  return withAccuracy(prints, accuracyOf(opt.accuracy, cik));
}

const NOT_LINES = new Set(['end', 'yearEnd', 'check', 'ebitda']);
/** The lines of the newest quarter, year and balance date. */
const newestLines = (o) => [['quarter', o.quarters?.[0]], ['year', o.years?.[0]], ['balance', o.balance?.[0]]].filter(([, r]) => r).flatMap(([period, r]) => Object.keys(r).filter((k) => !NOT_LINES.has(k) && r[k] && typeof r[k] === 'object').map((line) => ({ period, line, end: r.end, cell: r[line] })));
/** What the printed statements changed in the newest quarter, year and balance date against companyfacts alone. */
function printChanges(before, after) {
  const was = new Map(newestLines(before).map((x) => [x.period + x.line, x]));
  return newestLines(after).flatMap(({ period, line, end, cell }) => {
    const a = was.get(period + line)?.cell;
    if (!a || (has(a) === has(cell) && a.value === cell.value)) return [];
    return [{ line, period, end, before: a.value, reasonBefore: a.reason || null, after: cell.value, reason: cell.reason || null, label: cell.label || cell.lines?.join(' / ') || null, accn: cell.accn || null }];
  });
}

/** One firm: its official store entry and one row per listing. */
/** companyfacts of a firm with the filings read from their own instance; null when SEC has none. */
function loadFacts(opt, cik) {
  const file = path.join(opt.sec, 'facts', cik + '.json.gz'), plain = fs.existsSync(file) ? readGz(file) : null, instances = cachedInstances(opt.instances, cik);
  return instances.length ? withInstances(plain, instances) : plain;
}

/** The periodic reports in a filing list. */
function reportsOf(subs) {
  const recent = subs?.filings?.recent, out = [];
  if (recent) for (let i = 0; i < recent.form.length; i++) if (/^10-[QK]/.test(recent.form[i])) out.push({ form: recent.form[i], filed: recent.filingDate[i], reportDate: recent.reportDate[i], accn: recent.accessionNumber[i] });
  return out;
}

/**
 * What the old registrant adds to a firm, or why it adds nothing. Its own history counts too: where its figures may be those of another business or
 * were withdrawn in full, the two stay apart.
 * @param {object} opt Arguments of the run. @param {string} cik Today's CIK. @param {object|null} facts companyfacts of it.
 * @param {object[]} [changes] The read changes of a registrant.
 * @returns {object|null} null without --predecessors or without a read change; else the finding of joinFacts with change, subs and withdrawn of the old CIK.
 */
function predecessor(opt, cik, facts, changes = CHANGES) {
  const read = opt.predecessors ? readChange(changes, cik, opt.asOf) : null;
  if (!read) return null;
  if (read.refused) return { found: read.refused };
  const { change } = read, file = path.join(opt.predecessors, 'subs', change.oldCik + '.json.gz'), subs = fs.existsSync(file) ? readGz(file) : null;
  const { facts: joined, ...found } = joinFacts(change, subs && loadFacts({ sec: opt.predecessors, instances: opt.instances }, change.oldCik), facts, opt.asOf);
  if (!found.joined) return { found };
  if (Number(subs.cik) !== Number(change.oldCik)) throw new Error('[sec-report] filing list of ' + subs.cik + ' instead of ' + change.oldCik);
  const history = registrantHistory(subs, { asOf: opt.asOf, cleared: CLEARED }), withdrawn = withdrawnStatements(subs, { asOf: opt.asOf, entries: WITHDRAWN });
  const barred = history.unclear ? history.reason : withdrawn.hold;
  if (barred) return { found: { ...found, joined: false, reason: 'predecessor:' + barred } };
  const own = path.join(opt.sec, 'subs', cik + '.json.gz'), all = reportsOf(subs), listed = new Set(all.map((f) => f.accn)), from = String(change.date.slice(0, 4) - 3) + change.date.slice(4);
  if (reportsAlone(change, all, fs.existsSync(own) ? reportsOf(readGz(own)) : [], opt.asOf)) return { found: { ...found, joined: false, reason: 'predecessor-still-reports-alone' } };
  // Without its entry in the filing list an old report would count under the new CIK and link to a page that does not exist.
  const taken = Object.values(joined.facts).flatMap((names) => Object.values(names)).flatMap((x) => Object.values(x.units)).flat();
  if (taken.some((f) => /^10-[KQ]/.test(f.form) && f.filed > from && f.filed <= change.date && !listed.has(f.accn))) return { found: { ...found, joined: false, reason: 'predecessor-filing-list-too-short' } };
  return { found, change, subs, withdrawn, facts: joined, reports: all.filter((f) => f.filed <= change.date) };
}

/**
 * What is known of a firm beside its figures; after a join of both registrants.
 * @param {string} cik Today's CIK. @param {object|null} subs Its filing list. @param {string} asOf Data day. @param {object|null} old Joined result of predecessor(), else null.
 * @returns {{filings: object[], withdrawn: object, readings: object[], splits: object[]}} Periodic reports, withdrawal notices, read row names and splits.
 */
function knownOf(cik, subs, asOf, old) {
  const own = withdrawnStatements(subs, { asOf, entries: WITHDRAWN }), mine = (x) => x.cik === cik || (old && x.cik === old.found.cik);
  return { filings: old ? joinFilings(old.change, old.reports, reportsOf(subs)) : reportsOf(subs), withdrawn: old ? joinWithdrawn(own, old.withdrawn) : own, readings: READINGS.filter(mine), splits: SPLITS.filter(mine) };
}

const sheetOf = (s) => (s.kind === 'comprehensive' ? 'income' : s.kind);

/**
 * What the run lacks of a firm's newest report: its figures although SEC lists it, or one of its three printed statements. A statement is there with
 * three amounts in one column that ends on the report's day. No name of a row is asked for here; offPage compares the amounts.
 * @param {object} newest The firm's newest report as SEC lists it. @param {object} read The newest report with figures: accn, end.
 * @param {object} prints Printed statements by filing.
 * @returns {object[]} { accn, lacks } per report, empty when nothing is missing.
 */
function notRead(newest, read, prints) {
  const out = newest.missing === 'filing-not-in-companyfacts' ? [{ accn: newest.accn, lacks: ['figures'] }] : [], day = keyOf({ end: read.end });
  const own = (kind, key) => (kind === 'balance' ? key === day : key !== day && key.split('|')[0] === day.split('|')[0]);
  const there = (kind) => (prints[read.accn] || []).some((s) => sheetOf(s) === kind
    && [...new Set(s.rows.flatMap((r) => Object.keys(r.values)))].some((k) => own(kind, k) && s.rows.filter((r) => Number.isFinite(r.values[k])).length > 2));
  const lacks = ['income', 'cash', 'balance'].filter((k) => !there(k));
  return lacks.length ? [...out, { accn: read.accn, lacks }] : out;
}

/** The stored income pages, or lists without one, that could not be read, beside a data set or alone. @param {object} prints Printed statements by filing. @returns {{accn: string, page: string, why: string}[]} One entry per filing. */
const brokenPages = (prints) => Object.entries(prints).flatMap(([accn, statements]) => { const s = statements.find((x) => x.partsNotRead); return s ? [{ accn, ...s.partsNotRead }] : []; });

/** The four lines whose filed amounts must stand on the printed pages, with the names they are filed under. */
const ON_PAGE = { revenue: [...REVENUE_ORDER, ...OTHER_TOTALS], netIncome: ['NetIncomeLoss', 'ProfitLoss'], operatingCashFlow: ['NetCashProvidedByUsedInOperatingActivities'], assets: ['Assets'] };
const OFF_PAGE_SHARE = 0.01; // single firms print another total than they file (4 of 1,805 on 2026-12-23); more is a reader that loses rows

/**
 * Lines of a firm's newest report whose filed amount does not stand on its printed statement in the column of the same period. The filing itself is the
 * yardstick, so rows the reader lost or put under a wrong length show, whatever the firm calls them. A line the filing does not file is not asked for.
 * @param {object} read The newest report with figures: accn, form, end. @param {object} prints Printed statements by filing.
 * @param {object} facts The firm's companyfacts.
 * @returns {string[]} Names of the lines, empty when every filed one is printed.
 */
function offPage(read, prints, facts) {
  const usual = /^10-K/.test(read.form) ? 12 : 3, far = (f) => (f.start ? Math.abs(Number(keyOf(f).split('|')[1]) - usual) : 0);
  const printed = (f, line) => (prints[read.accn] || []).some((s) => sheetOf(s) === ({ operatingCashFlow: 'cash', assets: 'balance' }[line] || 'income') && s.rows.some((r) => Number.isFinite(r.values[keyOf(f)]) && Math.abs(Math.abs(r.values[keyOf(f)]) - Math.abs(f.val)) <= (s.tol ?? 0.01)));
  return Object.entries(ON_PAGE).filter(([line, concepts]) => {
    const filed = concepts.flatMap((c) => Object.values(facts.facts['us-gaap']?.[c]?.units || {}).flat()).filter((f) => f.accn === read.accn && f.end === read.end);
    // A cash flow statement prints the months so far, an income statement the quarter or the year.
    const asked = line === 'operatingCashFlow' ? filed : filed.filter((f) => far(f) === Math.min(...filed.map(far)));
    return asked.length && !asked.some((f) => printed(f, line));
  }).map(([line]) => line);
}

/** Whether so many newest reports lack a filed amount on their pages that the reader is the cause and the run ends red. @param {{lines: string[]}[]} firms offPage of every firm. @returns {boolean} */
const losesRows = (firms) => firms.filter((x) => x.lines.length).length > OFF_PAGE_SHARE * firms.length;

/** Income statement pages of one filing with the rows tagged by product (scripts/sec-statement-fetch.js --breakdowns yes); none when they were not fetched. */
function breakdownPages(opt, cik) {
  const held = new Map();
  return (accn) => {
    const dir = path.join(opt.sec, 'breakdown', cik, accn);
    if (!held.has(accn)) held.set(accn, fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /^R\d+\.htm\.gz$/.test(n)).sort().map((n) => readPage(zlib.gunzipSync(fs.readFileSync(path.join(dir, n))).toString('utf8'))) : []);
    return held.get(accn);
  };
}

function processFirm({ cik, listings }, opt) {
  const subsFile = path.join(opt.sec, 'subs', cik + '.json.gz');
  const subs = fs.existsSync(subsFile) ? readGz(subsFile) : null;
  const instances = cachedInstances(opt.instances, cik), alone = loadFacts(opt, cik), old = predecessor(opt, cik, alone), joined = old?.found.joined === true;
  const facts = joined ? old.facts : alone, known = knownOf(cik, subs, opt.asOf, joined ? old : null), { withdrawn } = known, registrant = registrantHistory(subs, { asOf: opt.asOf, cleared: CLEARED });
  const basis = { asOf: opt.asOf, sic: subs?.sic, ownNames: true, ...known, prints: facts ? printedStatements(opt, cik, facts, withdrawn, joined && old.found.cik) : {} }, official = officialStatements(facts, { ...basis, registrant });
  const proof = official.status === 'ok' ? quarterProof({ statements: official, facts, prints: basis.prints, filings: known.filings, cik }) : null;
  const pairs = official.status === 'ok' ? yearPairs(facts, official, { ...basis, sic: subs?.sic }) : null;
  const changed = official.status === 'ok' ? printChanges(filedStatements(facts, { ...basis, registrant }), official) : [];
  // Held back, but still counted: what the firm would have shown, and whether the second net below would have caught it too.
  const held = registrant.unclear ? officialStatements(facts, basis) : null;
  const read = facts && official.status === 'ok' ? newestReports(facts, { asOf: opt.asOf, withdrawn }).all[0] : null;
  const unread = read ? notRead(official.newest, read, basis.prints) : [], off = read ? { accn: read.accn, lines: offPage(read, basis.prints, facts) } : null;
  if (joined) markRegistrant(official, new Set(old.reports.map((f) => f.accn)), old.change);
  const entry = { cik, name: subs?.name || null, sic: subs?.sic || null, ...(old && { predecessor: old.found }), ...withRevenueBeforeHedging(official, subs?.sic, breakdownPages(opt, cik)), ...(pairs && { yearPairs: pairs }), ...(proof && { quarterProof: proof }) };
  const rows = listings.map(({ ticker, board }) => {
    const file = path.join(opt.snapshots, safeSnapshotFilename(ticker)), snap = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    const row = { ticker, cik, board, sic: entry.sic, status: official.status, currency: official.currency, newest: official.newest?.end || null, ...(instances.length && { missingAtSource: instances.length }), snapshot: !!snap, fields: {} };
    const currency = (held || official).currency;
    const meta = { fx: !!snap && (snap.meta.reportingCurrency !== currency || (snap.meta.reportingCurrencyOriginal || snap.meta.reportingCurrency) !== currency) };
    const today = vendorNewest(snap?.timeseries, 'revenueQ', 'revenueQEnds');
    row.todayEnd = today?.end || null; row.revenueToday = today && row.todayEnd && row.newest && dist(row.todayEnd, row.newest) <= END_TOL ? today.value : null;
    const q0 = official.quarters[0];
    for (const [name, key, ends] of QUARTER_FIELDS) {
      const cell = q0?.[name] || { value: null, reason: official.status };
      const c = compare(cell, q0?.end, vendorNewest(snap?.timeseries, key, ends));
      if (c.state === 'outside') c.cause = explain(facts, cell, c.today, opt.asOf, meta);
      row.fields[name] = { value: cell.value, reason: cell.reason, settledRounding: cell.settledRounding, rejected: cell.rejected, concept: cell.concept, proof: cell.proof, derivation: cell.derivation, ...c };
    }
    if (registrant.unclear) row.registrant = { reason: registrant.reason, changes: registrant.changes, withoutThisRule: { status: held.status, set: cutOver(held) } };
    if (withdrawn.notices.length) row.withdrawn = { hold: withdrawn.hold, notices: withdrawn.notices };
    row.changedByStatement = changed;
    row.printed = official.status === 'ok' ? newestLines(official).map(({ period, line, cell }) => ({ period, line, reason: cell.reason || null, label: cell.label || null, ...(cell.lines && { lines: cell.lines }) })) : [];
    row.ownSums = q0Sums(official);
    if (official.quartersNearYear?.length) row.nearYear = official.quartersNearYear;
    row.series = seriesDifference(held || official, snap?.timeseries, meta.fx);
    row.annual = compareYears(official, snap?.annual);
    row.set = cutOver(official);
    row.questions = questions(facts, official);
    row.figures = figures(official, subs, joined ? old.subs : null);
    if (old) row.predecessor = old.found;
    return row;
  });
  return { entry, rows, unread, off, broken: brokenPages(basis.prints) };
}

/** The figures an independent reader checks against the filing: value or reason, and the filings behind it. */
function figures(official, subs, oldSubs) {
  const q = official.quarters[0], y = official.years[0], out = {};
  const link = (accn) => { const at = (s) => s?.filings?.recent?.accessionNumber.indexOf(accn) ?? -1, home = at(subs) < 0 && at(oldSubs) >= 0 ? oldSubs : subs, i = at(home), recent = home?.filings?.recent; return 'https://www.sec.gov/Archives/edgar/data/' + Number(home?.cik || 0) + '/' + accn.replace(/-/g, '') + '/' + (i >= 0 ? recent.primaryDocument[i] : ''); };
  for (const [period, row, names] of [['newest quarter', q, ['revenue', 'grossProfit', 'operatingIncome', 'netIncome']], ['newest year', y, ['operatingCashFlow', 'capex']]]) for (const name of names) {
    const c = row?.[name];
    if (!c) { out[name] = { period, reason: official.status === 'ok' ? 'no-row' : official.status }; continue; }
    const accns = [...new Set([...(c.parts || []).map((x) => x.accn), c.accn].filter(Boolean))];
    out[name] = { period, end: row.end, start: c.start || null, value: has(c) ? c.value : null, reason: c.reason || null, unit: c.unit || official.currency, concept: c.concept || null, derivation: c.derivation || null, form: c.form || null,
      restated: !!c.restated, links: (accns.length ? accns : official.newest?.accn ? [official.newest.accn] : []).map(link) };
  }
  return out;
}

/**
 * Second net for a merger without a change of name: older quarters whose official figure is far from today's series. It only
 * lists firms for a person to look at and never chooses a figure. Revenue decides; net income only where fewer than two older
 * quarters of revenue meet.
 * @param {object} official Result of officialStatements. @param {object} timeseries The snapshot's quarters. @param {boolean} fx Today's series is in another currency.
 * @returns {object|null} { line, met, far, strong, quarters } or null when fewer than two older quarters meet.
 */
function seriesDifference(official, timeseries, fx) {
  if (fx || !timeseries || official.status !== 'ok') return null;
  for (const [name, key, ends] of [QUARTER_FIELDS[0], QUARTER_FIELDS[3]]) {
    const quarters = [];
    for (const q of official.quarters.slice(1, 8)) {
      const i = has(q[name]) ? (timeseries[ends] || []).findIndex((e) => e && dist(e.slice(0, 10), q.end) <= END_TOL) : -1, today = i < 0 ? null : num(timeseries[key]?.[i]);
      if (today !== null) quarters.push({ end: q.end, official: q[name].value, today, far: Math.abs(q[name].value - today) > FAR * Math.max(Math.abs(q[name].value), Math.abs(today)) });
    }
    if (quarters.length < 2) continue;
    const far = quarters.filter((q) => q.far).length;
    return { line: name, met: quarters.length, far, strong: far >= 2 && far * 2 >= quarters.length, quarters };
  }
  return null;
}

/**
 * Year and balance figures against today's snapshot. Figures meet only on the same fiscal year end, never by position; every
 * year both sides carry is counted, and the state of the newest official year is kept for each line.
 * @param {object} official Result of officialStatements. @param {object|null} annual The snapshot's annual block.
 * @returns {object} line -> { value: boolean, reason, state, within, outside }.
 */
function compareYears(official, annual) {
  const out = {}, at = (ends, end) => (Array.isArray(ends) ? ends.findIndex((e) => e && dist(e.slice(0, 10), end) <= END_TOL) : -1);
  const line = (key, rows, name, read, ends) => {
    const first = rows[0]?.[name], o = out[key] = { value: has(first), reason: has(first) ? null : first?.reason || (official.status !== 'ok' ? official.status : 'no-annual-report-yet'), state: null, within: 0, outside: 0 };
    rows.forEach((row, k) => {
      const i = at(ends, row.end), today = i < 0 ? null : read(i), cell = row[name];
      if (k === 0) o.state = has(cell) ? (today === null ? 'no-value-today' : close(cell.value, today) ? 'within' : 'outside') : today === null ? 'both-empty' : 'official-empty';
      if (has(cell) && today !== null) o[close(cell.value, today) ? 'within' : 'outside']++;
    });
    if (!rows.length) o.state = 'official-empty';
  };
  const years = official.years || [];
  for (const [name, key, sign] of YEAR_FIELDS) line('year:' + name, years, name, (i) => (num(annual?.[key]?.[i]) === null ? null : sign * num(annual[key][i])), annual?.[key + 'Ends']);
  const sheets = years.map((y) => (official.balance || []).find((b) => dist(b.end, y.end) <= 3) || { end: y.end });
  for (const [name, key] of BALANCE_FIELDS) line('balance:' + name, sheets, name, (i) => num(annual?.annualBalance?.[i]?.[key]), annual?.annualBalanceEnds);
  return out;
}

/** How the filing's own sums stand to the newest operating income the statement confirmed. */
const q0Sums = (official) => (has(official.quarters[0]?.operatingIncome) ? official.quarters[0].operatingIncome.ownSums || null : null);

/** What a listing would show at the cut: every group either complete or with the first gap and its reason. */
function cutOver(official) {
  const q = official.quarters, out = {};
  const run = (name, newestPrinted) => {
    if (official.status !== 'ok') return official.status;
    for (let i = 0; i < SET_QUARTERS; i++) {
      if (!q[i]) return 'fewer-than-eight-quarters-filed';
      if (!has(q[i][name]) && !(newestPrinted && q[i][name].newestPrinted)) return (i === 0 ? 'newest-quarter:' : i === 4 ? 'year-ago-quarter:' : 'other-quarter:') + q[i][name].reason;
      if (i && dist(q[i - 1].end, q[i].end) > 125) return 'quarters-do-not-adjoin';
    }
    return null;
  };
  for (const n of ['revenue', 'operatingIncome', 'netIncome', 'grossProfit']) { out[n + '8Q'] = run(n); out[n + '8QIfNewestPrintedWins'] = run(n, true); }
  const d = official.derived || {};
  const one = (c) => (official.status !== 'ok' ? official.status : has(c) ? null : c?.reason || 'missing');
  out.revenueNewest = one(q[0]?.revenue); out.revenueGrowth = one(d.growthYoY); out.revenueTTM = one(d.ttm?.revenue);
  out.netIncomeTTM = one(d.ttm?.netIncome); out.freeCashFlowTTM = one(d.ttm?.freeCashFlow);
  // A 10-K reports the year's average, not the fourth quarter's: at a fiscal year end the year's count stands for the newest one.
  const y = official.years || [], y0 = y[0], atYearEnd = q[0] && y0 && dist(q[0].end, y0.end) <= 3, shares = has(q[0]?.dilutedShares) || !atYearEnd ? q[0]?.dilutedShares : y0.dilutedShares;
  out.dilutedSharesNewest = one(shares);
  const noYear = official.status !== 'ok' ? official.status : y0 ? null : 'no-annual-report-yet';
  const years = (name, n) => { if (noYear) return noYear; for (let i = 0; i < n; i++) { if (!y[i]) return 'fewer-than-' + n + '-years-filed'; if (!has(y[i][name])) return 'year-' + (i + 1) + ':' + y[i][name].reason; } return null; };
  for (const [name, key] of [['revenue', 'revenue'], ['operatingIncome', 'operatingIncome'], ['netIncome', 'netIncome'], ['grossProfit', 'grossProfit']]) { out[key + '2Y'] = years(name, 2); out[key + '5Y'] = years(name, 5); }
  out.freeCashFlowYear = years('freeCashFlow', 1); out.shareBasedCompensationYear = years('shareBasedCompensation', 1);
  const b0 = official.balance?.[0], balance = (names) => (official.status !== 'ok' ? official.status : names.map((n) => (has(b0?.[n]) ? null : n + ':' + (b0?.[n]?.reason || 'missing'))).find(Boolean) || null);
  out.balance = balance(['cash', 'assets', 'equity']); out.balanceCurrent = balance(['currentAssets', 'currentLiabilities']); out.balanceLiabilities = balance(['liabilities']);
  out.revenueNewestAndYearAgo = out.revenueNewest || out.revenueGrowth;
  return out;
}

if (!isMainThread) {
  for (const firm of workerData.firms) {
    try { const { entry, ...rest } = processFirm(firm, workerData.opt); parentPort.postMessage({ cik: firm.cik, line: JSON.stringify(entry), ...rest }); }
    catch (e) { parentPort.postMessage({ cik: firm.cik, error: String(e && e.message || e) }); }
  }
}

/** Complete sets: the brief's, the quarters of the first cut, and everything a firm page shows. Every listing is complete or not in each. */
const SETS = {
  brief: ['revenueNewestAndYearAgo', 'netIncomeTTM', 'freeCashFlowYear'],
  quarters: ['revenue8Q', 'operatingIncome8Q', 'netIncome8Q'],
  full: ['revenue8Q', 'operatingIncome8Q', 'netIncome8Q', 'revenue5Y', 'operatingIncome5Y', 'netIncome5Y', 'freeCashFlowYear', 'balance', 'dilutedSharesNewest'],
};
const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
const sorted = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
const short = (r) => String(r).split(':').slice(0, 3).join(':');

const SAMPLE_SEED = 20261222, SAMPLE_SIZE = 30;
/** Seeded generator (mulberry32), so that the sample can be drawn again. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Thirty firms for the check against the printed filing, drawn by seed and never by how well a figure fits: three each with a
 * fiscal year not ending in December, a derived newest quarter, and a restated year figure or a refused concept; the rest goes
 * to the boards with the fewest firms so far.
 * @param {object[]} rows Listing rows. @returns {object[]} The drawn rows.
 */
function drawSample(rows) {
  const next = seeded(SAMPLE_SEED), pool = rows.filter((r) => r.status === 'ok' && r.figures.revenue.end).sort((a, b) => (a.ticker < b.ticker ? -1 : 1));
  for (let i = pool.length - 1; i > 0; i--) { const k = Math.floor(next() * (i + 1)); [pool[i], pool[k]] = [pool[k], pool[i]]; }
  const drawn = [], firms = new Set(), boards = {};
  const take = (r, group) => { drawn.push({ ...r, group }); firms.add(r.cik); boards[r.board] = (boards[r.board] || 0) + 1; };
  const strata = [['fiscal year not in December', (r) => r.figures.operatingCashFlow.end && !/-(12-\d\d|01-0\d)$/.test(r.figures.operatingCashFlow.end)], ['derived newest quarter', (r) => /^year-minus/.test(r.figures.revenue.derivation || '')],
    ['restated or changed concept', (r) => Object.values(r.figures).some((f) => f.restated) || (r.fields.revenue.rejected || []).length > 0]];
  const emptiest = (list) => { const low = Math.min(...list.map((r) => boards[r.board] || 0)); return list.find((r) => (boards[r.board] || 0) === low); };
  for (const [name, fits] of strata) for (let k = 0; k < 3; k++) { const list = pool.filter((r) => !firms.has(r.cik) && fits(r)); if (list.length) take(emptiest(list), name); }
  while (drawn.length < SAMPLE_SIZE) { const list = pool.filter((r) => !firms.has(r.cik)); if (!list.length) break; take(emptiest(list), 'random'); }
  return drawn;
}

/** One CSV field. */
const quote = (v) => { const t = v === null || v === undefined ? '' : String(v); return /[",;\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };

/** The list for the independent check: unexplained differences of the profit lines, then the seeded sample. */
function checkList(rows) {
  const head = ['part', 'group', 'ticker', 'board', 'figure', 'period', 'start', 'end', 'official', 'unit', 'reasonIfEmpty', 'today', 'todayEnd', 'concept', 'derivation', 'form', 'filing', 'earlierFilings'], lines = [head.join(',')];
  const add = (part, group, r, name) => {
    const f = r.figures[name], t = r.fields[name] || {};
    lines.push([part, group, r.ticker, r.board, name, f.period, f.start, f.end, f.value, f.unit, f.reason, t.today, t.todayEnd, f.concept, f.derivation, f.form, f.links?.[0], (f.links || []).slice(1).join(' ')].map(quote).join(','));
  };
  for (const name of ['grossProfit', 'operatingIncome', 'netIncome']) for (const r of rows) if (r.fields[name].cause === 'unexplained') add('unexplained', '', r, name);
  for (const r of drawSample(rows)) for (const name of ['revenue', 'netIncome', 'operatingCashFlow', 'capex']) add('sample', r.group, r, name);
  return lines.join('\n') + '\n';
}

/** Counts over all listings; every figure with its reverse. */
function summarise(rows) {
  const firms = new Set(rows.map((r) => r.cik)), report = { listings: rows.length, firms: firms.size, status: {}, fields: {}, cut: {} };
  for (const r of rows) inc(report.status, r.status);
  for (const [name] of QUARTER_FIELDS) {
    const f = report.fields[name] = { official: 0, officialFirms: 0, empty: 0, emptyReasons: {}, openedByRounding: 0, state: {}, causes: {}, proof: {} }, with1 = new Set();
    for (const r of rows) {
      const c = r.fields[name];
      if (c.value === null) { f.empty++; inc(f.emptyReasons, short(c.reason)); } else { f.official++; if (c.settledRounding) f.openedByRounding++; with1.add(r.cik); if (c.proof) inc(f.proof, c.proof); }
      inc(f.state, c.state); if (c.cause) inc(f.causes, c.cause);
    }
    f.officialFirms = with1.size; f.emptyReasons = sorted(f.emptyReasons); f.state = sorted(f.state); f.causes = sorted(f.causes); f.proof = sorted(f.proof);
  }
  for (const k of Object.keys(rows[0]?.set || {})) {
    const c = report.cut[k] = { complete: 0, empty: 0, reasons: {} };
    for (const r of rows) if (r.set[k] === null) c.complete++; else { c.empty++; inc(c.reasons, short(r.set[k])); }
    c.reasons = sorted(c.reasons);
  }
  report.years = {};
  for (const r of rows) for (const [k, c] of Object.entries(r.annual || {})) {
    const y = report.years[k] = report.years[k] || { official: 0, empty: 0, emptyReasons: {}, newestYear: {}, allYears: { within: 0, outside: 0 } };
    if (c.value) y.official++; else { y.empty++; inc(y.emptyReasons, short(c.reason)); }
    inc(y.newestYear, c.state); y.allYears.within += c.within; y.allYears.outside += c.outside;
  }
  for (const y of Object.values(report.years)) { y.emptyReasons = sorted(y.emptyReasons); y.newestYear = sorted(y.newestYear); }
  const best = report.revenueCandidates = {}; // refused concepts and, as description only, whether today's value equals them
  for (const r of rows) for (const c of r.fields.revenue.rejected || []) {
    const b = best[c.why] = best[c.why] || { listings: 0, equalsToday: 0, differsFromToday: 0 };
    b.listings++; if (c.value !== null && r.revenueToday !== null) b[close(c.value, r.revenueToday) ? 'equalsToday' : 'differsFromToday']++;
  }
  report.completeSets = {};
  for (const [name, needs] of Object.entries(SETS)) {
    const set = report.completeSets[name] = { needs, complete: 0, incomplete: 0, missesOnly: {}, missesAny: {}, boards: {} };
    for (const r of rows) {
      const m = needs.filter((k) => r.set[k] !== null), place = r.board || 'started, no board today', b = set.boards[place] = set.boards[place] || { complete: 0, incomplete: 0, missesOnly: {} };
      if (!m.length) { set.complete++; b.complete++; continue; }
      set.incomplete++; b.incomplete++;
      if (r.status !== 'ok') { const why = r.registrant || r.withdrawn?.hold ? r.status : 'no-10-Q-or-10-K'; inc(set.missesOnly, why); inc(b.missesOnly, why); continue; }
      for (const k of m) inc(set.missesAny, k);
      if (m.length === 1) { inc(set.missesOnly, m[0]); inc(b.missesOnly, m[0]); }
    }
    set.missesOnly = sorted(set.missesOnly); set.missesAny = sorted(set.missesAny);
  }
  report.statementCheck = { changedListings: 0, changes: {}, verdicts: {}, refusedLabels: {}, ownSums: {} };
  for (const r of rows) {
    const c = report.statementCheck;
    if (r.changedByStatement?.length) c.changedListings++;
    for (const x of r.changedByStatement || []) { const k = x.period + ' ' + x.line + ': ' + (x.after === null ? 'emptied, ' + x.reason : x.before === null ? 'opened, was ' + x.reasonBefore : 'other value'); (c.changes[k] = c.changes[k] || []).push(r.ticker); }
    for (const f of r.printed || []) { const k = f.period + ' ' + f.line; inc(c.verdicts[k] = c.verdicts[k] || {}, f.reason || 'ok'); if (f.reason && f.label) { const l = f.line + ', ' + f.reason + ': ' + f.label; (c.refusedLabels[l] = c.refusedLabels[l] || []).push(r.ticker + ' ' + f.period); } }
    if (r.ownSums) inc(c.ownSums, r.ownSums);
  }
  report.quartersNearYear = rows.flatMap((r) => (r.nearYear || []).map((x) => ({ ticker: r.ticker, ...x })));
  report.registrant = { heldBack: [], reasons: {}, completeWithoutThisRule: {} };
  report.withdrawn = { heldBack: {}, notices: {} };
  report.strongDifference = { compared: 0, tooFewQuarters: 0, strong: [], heldBackAnyway: [] };
  for (const r of rows) {
    if (r.registrant) {
      report.registrant.heldBack.push(r.ticker); inc(report.registrant.reasons, r.registrant.reason);
      for (const [name, needs] of Object.entries(SETS)) if (needs.every((k) => r.registrant.withoutThisRule.set[k] === null)) inc(report.registrant.completeWithoutThisRule, name);
    }
    if (r.withdrawn?.hold) (report.withdrawn.heldBack[r.withdrawn.hold] = report.withdrawn.heldBack[r.withdrawn.hold] || []).push(r.ticker);
    for (const n of r.withdrawn?.notices || []) inc(report.withdrawn.notices, n.state);
    if (!r.series) { report.strongDifference.tooFewQuarters++; continue; }
    report.strongDifference.compared++;
    if (r.series.strong) report.strongDifference[r.registrant ? 'heldBackAnyway' : 'strong'].push(r.ticker);
  }
  const ask = report.methodQuestions = { gains: { listings: 0, bySicGroup: {}, clean: {}, tickers: {} }, grossProfit: {}, netIncome: {}, growth: {} };
  for (const r of rows) {
    const x = r.questions;
    for (const k of ['grossProfit', 'netIncome', 'growth']) if (x[k]) inc(ask[k], x[k]);
    if (!x.gains) continue;
    const group = String(r.sic || '').padStart(4, '0').slice(0, 2), key = x.gains.kind + ' / ' + x.gains.clean;
    ask.gains.listings++; inc(ask.gains.clean, key); const b = ask.gains.bySicGroup[group] = ask.gains.bySicGroup[group] || {}; inc(b, key); (ask.gains.tickers[key] = ask.gains.tickers[key] || []).push(r.ticker);
  }
  report.newerQuarterThanToday = { officialNewer: 0, same: 0, todayNewer: 0, unknown: 0 };
  for (const r of rows) {
    const n = r.fields.revenue.value === null || !r.todayEnd ? 'unknown' : dist(r.newest, r.todayEnd) <= END_TOL ? 'same' : r.newest > r.todayEnd ? 'officialNewer' : 'todayNewer';
    report.newerQuarterThanToday[n]++;
  }
  return report;
}

async function main(args) {
  // --precision <output of scripts/sec-precision-fetch.js>: without it an amount that is repeated in a rougher unit than its sheet empties the figure.
  const at = args.indexOf('--precision'), precision = at < 0 ? null : args[at + 1], argv = at < 0 ? args : args.toSpliced(at, 2);
  if (precision === undefined) { console.error('--precision names no folder'); return 2; }
  const opt = { out: path.join('outputs', 'sec-official'), workers: String(Math.max(1, Math.min(3, os.availableParallelism() - 1))) };
  const names = { '--sec': 'sec', '--universe': 'universe', '--snapshots': 'snapshots', '--as-of': 'asOf', '--print': 'print', '--instances': 'instances', '--predecessors': 'predecessors', '--out': 'out', '--workers': 'workers' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  const lacking = ['sec', 'universe', 'snapshots', 'asOf', 'print'].filter((k) => !opt[k]);
  if (lacking.length) { console.error('missing arguments: ' + lacking.join(', ')); return 2; }
  const byTicker = new Map();
  for (const [cik, ts] of Object.entries(JSON.parse(fs.readFileSync(path.join(opt.sec, 'ciks.json'), 'utf8')).ciks)) for (const t of ts) byTicker.set(t, cik);
  const board = JSON.parse(fs.readFileSync(opt.universe, 'utf8')).rows.filter(inStartList), firms = new Map(), started = board.filter((r) => !r.b).length;
  const left = { withSuffix: 0, withoutCik: [] };
  for (const r of board) {
    const cik = byTicker.get(r.t);
    if (!cik) { if (r.t.includes('.')) left.withSuffix++; else left.withoutCik.push(r.t); continue; }
    (firms.get(cik) || firms.set(cik, { cik, listings: [] }).get(cik)).listings.push({ ticker: r.t, board: r.b || null });
  }
  if (precision) {
    const ours = new Set([...firms.keys()].map(Number)), work = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-accuracy-'));
    process.once('exit', () => fs.rmSync(work, { recursive: true, force: true }));
    opt.accuracy = await statedAccuracy(precision, path.join(work, 'kept'), (cik) => ours.has(cik));
  }
  const list = [...firms.values()].sort((a, b) => (a.cik < b.cik ? -1 : 1)), n = Math.max(1, Number(opt.workers) || 1);
  const lines = new Map(), rows = [], errors = [], unread = [], off = [], broken = [];
  await Promise.all(Array.from({ length: n }, (_, k) => new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: { firms: list.filter((_x, i) => i % n === k), opt } });
    w.on('message', (m) => { if (m.error) errors.push({ cik: m.cik, error: m.error }); else { lines.set(m.cik, m.line); rows.push(...m.rows); unread.push(...m.unread.map((x) => ({ cik: m.cik, ...x }))); broken.push(...m.broken.map((x) => ({ cik: m.cik, ...x }))); if (m.off) off.push({ cik: m.cik, ...m.off }); } });
    w.on('error', reject); w.on('exit', (code) => (code ? reject(new Error('worker exit ' + code)) : resolve()));
  })));
  rows.sort((a, b) => (a.ticker < b.ticker ? -1 : 1));
  const byCik = (a, b) => (a.cik < b.cik ? -1 : 1), away = off.filter((x) => x.lines.length).sort(byCik), lost = losesRows(off);
  const report = { asOf: opt.asOf, boardListings: board.length, ...(started && { startedListings: started }), notLinked: { withSuffix: left.withSuffix, withoutCik: left.withoutCik.sort() }, errors, newestNotRead: unread.sort(byCik), pagesNotRead: broken.sort(byCik), newestOffPage: { firms: off.length, red: lost, list: away },
    ...(opt.predecessors && { predecessors: rows.filter((r) => r.predecessor).map((r) => ({ ticker: r.ticker, cik: r.cik, ...r.predecessor })) }), ...summarise(rows) };
  fs.mkdirSync(opt.out, { recursive: true });
  writeFileAtomic(path.join(opt.out, 'statements.ndjson.gz'), zlib.gzipSync([...lines.keys()].sort().map((k) => lines.get(k)).join('\n') + '\n'));
  writeFileAtomic(path.join(opt.out, 'listings.json'), JSON.stringify(rows));
  writeFileAtomic(path.join(opt.out, 'pruefliste.csv'), checkList(rows));
  writeFileAtomic(path.join(opt.out, 'statement-check.csv'), ['ticker,cik,board,line,period,end,before,reasonBefore,after,reasonAfter,rowLabel,accn', ...rows.flatMap((r) => (r.changedByStatement || []).map((x) => [r.ticker, r.cik, r.board, x.line, x.period, x.end, x.before, x.reasonBefore, x.after, x.reason, x.label, x.accn].map(quote).join(',')))].join('\n') + '\n');
  writeFileAtomic(path.join(opt.out, 'reihenabweichung.csv'), ['ticker,cik,board,heldBack,line,quartersMet,quartersFar,end,official,today', ...rows.filter((r) => r.series?.strong).flatMap((r) => r.series.quarters.map((q) => [r.ticker, r.cik, r.board, r.registrant ? 'yes' : 'no', r.series.line, r.series.met, r.series.far, q.end, q.official, q.today].join(',')))].join('\n') + '\n');
  writeFileAtomic(path.join(opt.out, 'report.json'), JSON.stringify(report, null, 1) + '\n');
  console.log(JSON.stringify(report, null, 1));
  if (errors.length) console.error(errors.length + ' firms could not be read: ' + errors.sort(byCik).map((x) => x.cik + ' ' + x.error).join('; '));
  if (unread.length) console.error(unread.length + ' newest reports not read in full: figures or printed statements are missing');
  // One broken page empties the calculated gross profit of its firm and nothing else; it is named and does not turn the run red.
  if (broken.length) console.error(broken.length + ' stored income pages not read, no gross profit calculated for: ' + broken.map((x) => x.cik + ' ' + x.accn + ' ' + x.page).join(', '));
  if (lost) console.error(away.length + ' of ' + off.length + ' newest reports file an amount that their printed pages lack: the reader loses rows');
  return errors.length || unread.length || lost ? 1 : 0;
}

if (isMainThread && require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e); process.exitCode = 1; });
module.exports = { predecessor, printedStatements, brokenPages, knownOf, notRead, offPage, losesRows, loadFacts, printedSets, compare, compareYears, seriesDifference, cutOver, summarise, vendorNewest, drawSample, questions };
