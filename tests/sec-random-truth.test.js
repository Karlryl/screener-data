'use strict';
// tests/sec-random-truth.test.js: statements and filings made up at random from a truth that is known (W17 step 2k). What the readers show is right or empty, never wrong; a page with one profit, filed as it is printed, is shown.
// SEEDS=200000 node tests/sec-random-truth.test.js tries more; a failure names its seed. Amounts are small on purpose, so that rows agree by chance.
const test = require('node:test'), assert = require('node:assert/strict');
const { printedLines } = require('../lib/sec-printed-lines.js'), { withoutContradicted } = require('../lib/sec-later-filings.js');
const { latestReport } = require('../lib/sec-latest-report.js'), { readSeries } = require('../lib/sec-quarter-series.js');
const SEEDS = Number(process.env.SEEDS) || 1500, FIRST = Number(process.env.FIRST) || 1, M = 1e6;

/** Random numbers that repeat for a seed (mulberry32). */
function dice(seed) {
  let a = seed * 2654435761 >>> 0;
  const next = () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  return { int, chance: (p) => next() < p, one: (l) => l[int(0, l.length - 1)], mix: (l) => l.map((x) => [next(), x]).sort((x, y) => x[0] - y[0]).map((x) => x[1]) };
}

const KEY = '202609|3', DAY = { start: '2026-07-01', end: '2026-09-30' };
const MINORITY = [['us-gaap:NetIncomeLossAttributableToNoncontrollingInterest', 'Less: net income attributable to noncontrolling interests'], ['us-gaap:NetIncomeLossAttributableToRedeemableNoncontrollingInterest', 'Net (income) loss attributable to redeemable non-controlling interests'], ['own:Units', 'Noncontrolling interests in the Operating Partnership'], ['us-gaap:NetIncomeLossAttributableToNoncontrollingInterest', 'Noncontrolling interests']];
const EARLIER = [['own:Before', 'Net income attributable to X LLC prior to the reorganization'], ['own:Predecessor', 'Net loss attributable to Predecessor'], ['own:PreIpo', 'Net income (loss) - pre-IPO'], ['us-gaap:NetIncomeLoss', 'Net income / loss attributable to predecessor prior to IPO'], ['us-gaap:NetIncomeLoss', 'Net income attributable to predecessor after tax']];
const CLAIMS = [['us-gaap:PreferredStockDividendsIncomeStatementImpact', 'Preferred stock dividends'], ['us-gaap:DividendsPreferredStock', 'Less: Dividends declared on preferred shares'], ['own:Preference', 'Preference share dividends'], ['us-gaap:UndistributedEarningsLossAllocatedToParticipatingSecuritiesBasic', 'Earnings allocated to participating securities'], ['own:Deemed', 'Deemed dividend on Series A stock'], ['own:Accretion', 'Accretion of redeemable shares'], ['own:Redemption', 'Redemption premium on Series B'], ['own:Partner', "General partner's interest"], ['own:Both', 'Dividends on preferred stock and redeemable noncontrolling interests']];
/** Rows on no list: a name nobody has read before, one that speaks of two kinds of holders, or an adjustment without an owner. Whose share they are, only the truth below knows. */
const STRANGE = [['own:SeriesA', 'Distributions to Series A holders'], ['own:Holders', 'Amounts due to certain holders'], ['own:Mixed', 'Noncontrolling interests and preferred unit distributions'], ['own:Mixed', 'Dividends on preferred stock and noncontrolling interests'], ['own:Two', 'Distributions to common and preferred stockholders'], ['own:Spin', 'Adjustment for expenses from pre-spin periods'], ['own:Slash', 'Predecessor / noncontrolling interests'], ['us-gaap:NetIncomeLossAttributableToNoncontrollingInterest', 'Less: earnings on preferred stock, after tax'], ['own:Sub', 'Less: preferred dividends of subsidiaries'], ['own:Profit', 'Net income attributable to Other Holdings LLC']];
/** Names nobody has read before: one word of the second list makes them strange, whatever stands beside it. */
const WORDS = 'net income of the other holders share allocation interest participation continuing members preferred noncontrolling units adjustment series period owners'.split(' '), UNREAD = ['tracking', 'legacy', 'program', 'tranche', 'founders', 'sponsor', 'levy'];
/** Filed concepts under which a row above the first profit looks like a cost, a tax, a figure per share or nothing at all (fourth blind reading). */
const DISGUISE = ['us-gaap:IncomeTaxExpenseBenefit', 'us-gaap:PreferredStockDividendsPerShareDeclared', 'us-gaap:EarningsPerShareBasic', 'us-gaap:InterestExpense', 'us-gaap:CostsAndExpenses', 'us-gaap:OperatingIncomeLoss', 'us-gaap:GainLossOnSaleOfProperties', 'us-gaap:OtherComprehensiveIncomeLossNetOfTax', 'us-gaap:IncomeLossFromContinuingOperations', 'own:Row'];
const COMMON = ['Net income attributable to common stockholders', 'Net income (loss) available to common shareholders', 'NET INCOME ATTRIBUTABLE TO COMMON UNITS AND IDRs'], COMPANY = ['Net income attributable to the Company', 'Net income (loss) attributable to X Inc.', 'Net income', 'Owners of the Company'];

const NAMED = COMPANY.filter((l) => l !== 'Net income');

/** One amount, written as filers write it: with a slash, a remark, a note. */
const written = (d, label) => { const l = d.chance(0.2) ? label.replace(/net income( \(loss\))?/i, d.one(['Net income / loss', 'Net income/(loss)', 'Net (loss) income', 'Net earnings'])) : label; return d.chance(0.15) ? l + d.one([', after tax', ' (Note 4)', ', net of tax']) : l; };

/** An income statement whose profit of the parent's holders, before their preferred claims, is known. */
function statement(seed) {
  const d = dice(seed), small = () => d.one([0, 1, 2, 3, 5, 5, 10, 10, 10, 20]) * (d.chance(0.25) ? -1 : 1), printedAs = (v) => (d.chance(0.5) ? v : -v);
  const total = d.int(-15, 15) * d.one([1, 5, 10]), others = d.mix(MINORITY).slice(0, d.int(0, 2)).map((r) => [...r, small()]), earlier = d.chance(0.25) ? [[...d.one(EARLIER), small() * d.one([1, 3])]] : [];
  const claims = d.mix(CLAIMS).slice(0, d.one([0, 0, 1, 1, 2, 3])).map((r) => [...r, Math.abs(small())]), nameless = d.chance(0.15) ? [[...(d.chance(0.5) ? d.one(STRANGE) : ['own:Words', d.mix([d.one(UNREAD), ...d.mix(WORDS).slice(0, d.int(1, 4))]).join(' ')]), Math.abs(small())]] : [], theirs = nameless.map((r) => d.one([0, 0, r[2], d.int(0, r[2])])); // what of it belongs to others, and is no claim on the parent
  const sum = (rows) => rows.reduce((s, r) => s + r[2], 0), parent = total - sum(others) - sum(earlier) - theirs.reduce((s, v) => s + v, 0), rest = total - sum(others) - sum(earlier) - sum(claims) - sum(nameless);
  const line = ([concept, label, v]) => [concept, written(d, label), printedAs(v)], tags = d.mix(['us-gaap:NetIncomeLoss', 'us-gaap:NetIncomeLossAvailableToCommonStockholdersBasic', 'own:Profit', 'own:Rest']);
  const taken = claims.length + nameless.length > 0, showsParent = !taken || d.chance(0.4), rows = [['us-gaap:Revenues', 'Revenues', 900], d.chance(0.5) ? ['us-gaap:IncomeTaxExpenseBenefit', 'Income tax expense', 7] : ['us-gaap:OperatingIncomeLoss', 'Operating income', 100], [d.one(['us-gaap:ProfitLoss', 'us-gaap:ProfitLoss', 'own:All', 'us-gaap:IncomeLossFromContinuingOperationsIncludingPortionAttributableToNoncontrollingInterest']), 'Net income', total]];
  const plain = !taken && !others.length && !earlier.length && d.chance(0.5); let filed = null; const profit = (tag, label, v) => { rows.push([tag, written(d, label), v]); if (tag === 'us-gaap:NetIncomeLoss' || (filed === null && d.chance(0.5))) filed = v; };
  if (plain) { filed = total; rows.splice(1, 0, ['us-gaap:CostsAndExpenses', 'Total costs and expenses', 800]); } // one profit, printed once
  else if (showsParent) { rows.push(...d.mix([...others, ...earlier]).map(line)); profit(tags[0], d.one(taken ? NAMED : [...NAMED, ...COMMON]), parent); rows.push(...d.mix([...claims, ...nameless]).map(line)); }
  else rows.push(...d.mix([...others, ...earlier, ...claims, ...nameless]).map(line));
  // A row after claims nobody can recognise is one the name gives away; under a neutral name the page itself is misleading.
  if (taken) profit(tags[1], d.one(nameless.length ? COMMON : [...COMMON, ...COMPANY]), rest);
  if (!plain && d.chance(0.4)) { const more = Math.abs(small()); rows.push(['own:Allocated', 'Undistributed earnings allocated to participating securities', printedAs(more)], [d.chance(0.5) ? tags[2] : 'us-gaap:NetIncomeLossAvailableToCommonStockholdersBasic', 'Net income available to common shareholders, basic', rest - more]); if (d.chance(0.3)) rows.push(['us-gaap:NetIncomeLossAvailableToCommonStockholdersDiluted', d.one(['Diluted', 'Net income available to common shareholders, diluted']), rest - more + d.int(0, 20)]); }
  const first = rows.findIndex((r) => r[2] === total && r[1] !== 'Revenues' && /^net/i.test(r[1])), open = !plain && nameless.some((r) => r[2] !== 0), amount = (r) => ({ concept: r[0], label: r[1], values: r[2] === null ? {} : { [KEY]: r[2] * M } });
  if (!plain) {
    if (d.chance(0.2)) rows.splice(d.int(first + 1, rows.length), 0, [...d.one(rows.slice(first))]); // printed once more
    if (d.chance(0.2)) rows.splice(d.int(first + 1, rows.length), 0, ['us-gaap:NetIncomeLossAttributableToParentAbstract', d.one(['Net income attributable to:', 'Amounts attributable to common stockholders:', 'Less:']), null]); // a heading
    if (d.chance(0.3)) rows.push(['us-gaap:EarningsPerShareBasic', 'Basic (in dollars per share)', 1 / M], ...(d.chance(0.3) ? [[...d.one(STRANGE), 7]] : [])); // what follows the earnings per share is another table
  }
  // A share somebody gets before the first profit is printed: the page no longer shows what was earned before it.
  const before = d.chance(0.15) ? [d.one(DISGUISE), d.one([...STRANGE, ...CLAIMS, ...EARLIER, ['', 'Entitlement of the ' + d.one(UNREAD)], ['', d.one(UNREAD) + ' share of gain on sale']])[1], d.int(2, 20)] : null;
  if (before) rows.splice(first, 0, before);
  if (filed === null) filed = rows.find((r) => r[0] === 'us-gaap:NetIncomeLoss')?.[2] ?? null;
  return { parent, filed, plain: plain && !before, open: open || !!before, rows: rows.map(amount) };
}

/** What the box and the quarter series publish of such a page, by their own whole way from the filed facts. */
function published({ rows, filed }) {
  const accn = '0000000009-26-000003', day = '2026-11-02', gaap = {}, fact = (concept, val) => { gaap[concept] = { units: { USD: [{ ...DAY, accn, filed: day, form: '10-Q', fy: 2026, fp: 'Q3', val }] } }; };
  for (const r of rows) if (r.concept.startsWith('us-gaap:') && KEY in r.values) fact(r.concept.slice(8), r.values[KEY]);
  if (filed !== null) fact('NetIncomeLoss', filed * M);
  const subs = { cik: 9, name: 'X Inc.', sic: '3571', formerNames: [], filings: { files: [], recent: { form: ['10-Q'], filingDate: [day], reportDate: [DAY.end], accessionNumber: [accn], items: [''], primaryDocument: ['x.htm'] } } };
  const given = () => ({ subs, facts: { cik: 9, entityName: 'Made up', facts: { 'us-gaap': structuredClone(gaap) } }, prints: { [accn]: [{ kind: 'income', tol: 0.5 * M, rows: structuredClone(rows) }] }, asOf: '2026-11-03' });
  const box = latestReport(given()), series = readSeries({ ...given(), instances: [] });
  return [box.quarters?.[0]?.netIncome?.value, series.firm?.quarters?.[0]?.netIncome?.value].filter((v) => v !== undefined && v !== null);
}

test('net income is the profit of the parent before its preferred claims, or empty, whatever a page prints', () => {
  let shown = 0, among = 0, out = 0;
  for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
    const s = statement(seed), a = printedLines([{ kind: 'income', tol: 0.5 * M, rows: s.rows }], [], (c) => (c === 'NetIncomeLoss' && s.filed !== null ? s.filed * M : null), ['X Inc.'])('netIncome', KEY);
    const say = () => `seed ${seed}: right is ${s.parent}, filed ${s.filed}\n` + s.rows.map((r) => `${r.values[KEY] / M} ${r.label} <${r.concept}>`).join('\n');
    if (s.open) assert.ok(!a.rows, 'a row nobody can place, and yet ' + a.rows?.[0].values[KEY] / M + ' is shown, ' + say());
    if (s.plain) assert.ok(a.rows, 'one profit, and yet nothing is shown (' + a.reason + '), ' + say());
    if (a.rows) { shown++; if (!s.plain) among++; assert.ok(Math.abs(a.rows.reduce((t, r) => t + r.values[KEY], 0) - s.parent * M) <= M, 'the reader shows ' + a.rows[0].values[KEY] / M + ', ' + say()); }
    if (seed % 5 === 0) for (const v of published(s)) { out++; assert.ok(Math.abs(v - s.parent * M) <= M, 'published ' + v / M + ', ' + say()); }
  }
  assert.ok(shown > SEEDS / 8 && among > SEEDS / 20 && out > SEEDS / 40, `only ${shown} read, ${among} of them among other rows, and ${out} published of ${SEEDS}: the test proves little`);
});

const SPAN = { q1: ['2025-01-01', '2025-03-31'], q2: ['2025-04-01', '2025-06-30'], q3: ['2025-07-01', '2025-09-30'], q4: ['2025-10-01', '2025-12-31'], h1: ['2025-01-01', '2025-06-30'], m9: ['2025-01-01', '2025-09-30'], year: ['2025-01-01', '2025-12-31'], n1: ['2026-01-01', '2026-03-31'], n2: ['2026-04-01', '2026-06-30'], n3: ['2026-07-01', '2026-09-30'], nh: ['2026-01-01', '2026-06-30'], n9: ['2026-01-01', '2026-09-30'] };
const HOLDS = { h1: ['q1', 'q2'], m9: ['q1', 'q2', 'q3'], year: ['q1', 'q2', 'q3', 'q4'], nh: ['n1', 'n2'], n9: ['n1', 'n2', 'n3'] }, QUARTERS = ['n3', 'n2', 'n1', 'q4', 'q3', 'q2', 'q1'];
/** The filings in their order: day, what each prints on its own, what it gives again. */
const FILINGS = [['a1', '2025-05-02', ['q1'], []], ['a2', '2025-08-01', ['q2', 'h1'], ['q1']], ['a3', '2025-11-03', ['q3', 'm9'], ['q1', 'q2', 'h1']], ['k', '2026-02-20', ['year'], ['q4', 'm9', 'q1', 'q2', 'q3']], ['b1', '2026-05-04', ['n1'], ['q1']], ['b2', '2026-08-03', ['n2', 'nh'], ['q2', 'h1', 'n1']], ['b3', '2026-11-02', ['n3', 'n9'], ['q3', 'm9', 'n1', 'n2', 'nh', 'year']]];

/** Seven filings of a firm that corrects some quarters on the way, and files some amounts under a wrong date as well. */
function books(seed) {
  const d = dice(seed), losses = d.chance(0.3), amount = () => 10 * d.int(1, 6) * (losses && d.chance(0.4) ? -1 : 1), truth = Object.fromEntries(QUARTERS.map((q) => [q, amount()])), rows = [], cells = {}, history = [], sum = (p, b) => (HOLDS[p] || [p]).reduce((s, q) => s + b[q], 0), of = (p) => sum(p, truth);
  const ends = (p) => SPAN[p][1];
  FILINGS.forEach(([accn, filed, own, again], i) => {
    const older = QUARTERS.filter((q) => ends(q) < SPAN[own[0]][0] || (accn === 'k' && q !== 'q4' && q[0] === 'q'));
    // A correction: an older quarter gets another amount, often that of its neighbour or the one it had before, or nothing is left of it.
    if (i && d.chance(0.35)) for (const q of d.mix(older).slice(0, d.int(1, 2))) truth[q] = d.one([0, amount(), truth[d.one(QUARTERS)], truth[d.one(QUARTERS)], d.one(history)[q]]);
    history.push({ filed, ...truth });
    const mine = [...own, ...again.filter(() => d.chance(0.45))].map((p) => ({ accn, filed, p, val: of(p), right: true }));
    if (d.chance(0.4)) {
      const wrong = (r, p) => { if (p && r.val && p !== r.p && !mine.some((x) => x.p === p)) mine.push({ accn, filed, p, val: r.val, right: false }); }, r = d.one(mine), other = d.one(Object.keys(SPAN).filter((p) => ends(p) <= ends(own[0])));
      wrong(r, other);
      if (d.chance(0.4)) { const before = (p) => (p[0] === 'n' ? { n1: 'q1', n2: 'q2', n3: 'q3', nh: 'h1', n9: 'm9' }[p] : null), b = mine.find((x) => x.p === before(r.p)); if (b) wrong(b, before(other)); }
    }
    rows.push(...mine);
    if (accn === 'k') { const nine = rows.find((r) => r.accn === 'a3' && r.p === 'm9'); cells.q4 = { value: of('year') - nine.val, parts: [['k', 'year', of('year')], ['a3', 'm9', nine.val]] }; } else cells[own[0]] = { value: truth[own[0]], accn };
  });
  return { rows, cells, always: (p, from, val) => history.every((b) => b.filed < from || sum(p, b) === val) };
}

/** Seeds that found a wrong quarter: the first under the rules of the third blind reading, the others while the next ones were written. They count only as long as books() makes up the same filings. */
const CAUGHT = [54340, 11005472, 11008709, 11259734, 11524345];

test('a quarter stays only while no later filing speaks against it, whatever else stands under a wrong date', () => {
  let shown = 0, all = 0;
  for (const seed of [...CAUGHT, ...Array.from({ length: SEEDS }, (_, n) => FIRST + n)]) {
    const { rows, cells, always } = books(seed), day = Object.fromEntries(FILINGS.map((f) => [f[0], f[1]])), span = (p) => ({ start: SPAN[p][0], end: SPAN[p][1] });
    const quarters = QUARTERS.map((q) => { const c = cells[q]; return { end: SPAN[q][1], revenue: { ...span(q), value: c.value * M, concept: 'Revenues', accn: c.accn || 'k', derivation: c.parts ? 'year-minus-9M' : 'reported-3M', ...(c.parts && { uncertainty: M, parts: c.parts.map(([accn, p, val]) => ({ accn, ...span(p), val: val * M })) }) } }; });
    const facts = { facts: { 'us-gaap': { Revenues: { units: { USD: rows.map((r) => ({ accn: r.accn, ...span(r.p), val: r.val * M })) } } } } };
    const left = withoutContradicted({ status: 'ok', currency: 'USD', quarters }, facts, FILINGS.map(([accn, filed]) => ({ accn, filed })), ['revenue']).quarters.map((q) => q.revenue.value), value = Object.fromEntries(QUARTERS.map((q, i) => [q, left[i] === null ? null : left[i] / M]));
    // The last word on a period, where it stands under its right date and nothing was corrected after it.
    const last = (p) => { const r = rows.filter((x) => x.p === p).sort((x, y) => (x.filed < y.filed ? 1 : -1))[0]; return r && r.right && always(p, r.filed, r.val) ? r : null; };
    const say = (what) => `seed ${seed}: ${what}\nshown ${JSON.stringify(value)}\n` + rows.map((r) => `${r.accn} ${r.p} ${r.val}${r.right ? '' : ' (wrong date)'}`).join('\n');
    // A turned sign alone disputes nothing (U-Haul), so a calculated -10 beside a filed 10 stands.
    for (const q of QUARTERS) {
      all++; if (value[q] === null) continue; shown++;
      const c = cells[q], own = c.parts ? 'k' : c.accn;
      for (const [p, v, since] of [[q, value[q], own], ...(c.parts || []).map(([accn, p, v]) => [p, v, accn])]) { const r = last(p); if (r && r.filed >= day[since]) assert.equal(Math.abs(v), Math.abs(r.val), say(`${q} rests on ${v} for ${p}, ${r.accn} says ${r.val}`)); }
    }
    for (const [p, qs] of Object.entries(HOLDS)) { const r = last(p); if (r && qs.every((q) => value[q] !== null)) assert.equal(qs.reduce((s, q) => s + value[q], 0), r.val, say(`${p} is ${r.val} in ${r.accn}`)); }
  }
  assert.ok(shown > all / 3, `only ${shown} of ${all} quarters stand: the test proves little`);
});
