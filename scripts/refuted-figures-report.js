#!/usr/bin/env node
'use strict';
/**
 * scripts/refuted-figures-report.js: what a person has to look at in configs/refuted-figures.json (dates and steps: docs/refuted-figures.md).
 * Reads the committed SEC store, the Yahoo store and, where present, the packets. Writes nothing and is no gate.
 * With --scan it also reads the filed data of every US firm whose newest period is not a fiscal year (about 1,700, one request each, SEC_CONTACT needed)
 * and lists the firms that printed last year's months anew. The daily run never calls it.
 *   node scripts/refuted-figures-report.js [--scan] [--dirs=snapshots,snapshots-smallcap] [--day=2027-02-01]
 */
const fs = require('node:fs');
const path = require('node:path');
const R = require('../lib/refuted-figures.js');
const { candidates, scopeOf } = require('../lib/scope-detect.js');
const { secTtmFromFacts } = require('../lib/fcf-ttm.js');
const { annualPeriodEnds } = require('../lib/annual-pairs.js');
const { norm } = require('../src/scoring/snapshot.js');
const ROOT = path.join(__dirname, '..');
const DAY = 86400000, REPORT_DUE_DAYS = 120; // the next quarter ends about 90 days later and is published some weeks after that

/**
 * Read the filed data of the firms whose trailing revenue is a sum (year + months - months) and look for months printed anew.
 * @param {object} sec SEC store by CIK; a firm whose newest period is a fiscal year has no such sum and is not read.
 * @param {function(string):Promise<object|null>} get companyfacts document of a CIK, null when there is none.
 * @returns {Promise<{found:object, read:number, failed:string[]}>} found: entries by CIK, each with `scope` (null: one basis).
 */
async function scan(sec, get) {
  const found = {}, failed = []; let read = 0;
  for (const [cik, e] of Object.entries(sec)) {
    if (!e || !e.ok || /^10-K/.test(String(e.form))) continue;
    try {
      const doc = await get(cik), r = doc ? secTtmFromFacts(doc) : { ok: false };
      if (!r.ok) { failed.push((e.tickers || [cik])[0]); continue; }
      read++; found[cik] = { tickers: e.tickers, ...r, scope: scopeOf(doc, r) };
    } catch { failed.push((e.tickers || [cik])[0]); }
  }
  return { found, read, failed };
}

/**
 * @param {{sec:object, vendor:object, snaps:Map<string,object>, day:string, table?:object, found?:object}} input stores (byCik, byTicker), packets by ticker, run day, firms of scan().
 * @returns {{candidates:object[], rows:object[], growth:object[], growthOpen:object[], missing:string[]}} missing: watched firms whose packets are absent or carry no year end.
 */
function report({ sec, vendor, snaps, day, table = R.TABLE, found = {} }) {
  const rows = table.rows.map((r) => {
    const e = r.cik && sec[r.cik], last = r.yearLeg ? r.yearLeg.until : r.end, notes = [];
    const passed = (d) => !!d && Date.parse(d) - Date.parse(last) > (r.yearLeg ? -1 : 1) * R.SAME_PERIOD_DAYS * DAY;
    const still = [], beside = [];
    for (const t of r.listings) {
      const v = vendor[t], s = snaps.get(t);
      if (v && v.ok && R.samePeriod(v.end, r.end) && R.near(v.revenue, r.revenue)) still.push(t + ' (Yahoo row)');
      if (!s) { if (snaps.size) notes.push(t + ': no packet'); continue; }
      const end = s.timeseries && s.timeseries.revenueQEnds && s.timeseries.revenueQEnds[0], rev = s.metrics && s.metrics.revenueTTM && s.metrics.revenueTTM.value;
      const quarter = end ? String(end).slice(0, 10) : null, same = R.samePeriod(quarter, r.end), old = R.near(rev, r.revenue, R.SAME_SUM_TOL);
      if (typeof rev !== 'number') notes.push(t + ': packet without revenue, its ratios are not judged');
      else if (!quarter && !old) notes.push(t + ': packet without quarter end, only the refuted amount itself is recognised');
      if (old || (same && R.near(rev, r.revenue))) still.push(t + ' (packet)');
      if (old && !same) beside.push(`${t} (newest quarter ${quarter || 'not named'})`);
    }
    const next = passed(e && e.end), state = next ? (still.length ? 'new report, old sum still in ' + still.join(', ') : 'ended')
      : Date.parse(day) - Date.parse(last) > REPORT_DUE_DAYS * DAY ? 'no newer report, look why' : Date.parse(day) - Date.parse(last) > 30 * DAY ? 'ends with the next report' : 'active';
    if (beside.length) notes.push('the packet still carries the old sum beside another quarter, its ratios stay empty: ' + beside.join(', '));
    if (next && found[r.cik] && found[r.cik].scope) notes.push('the new sum mixes two bases again');
    return { caseId: r.caseId, firm: r.firm, listings: r.listings, end: r.end, secEnd: e ? e.end || null : null, state, notes };
  });
  const years = (t) => { const s = snaps.get(t); if (!s) return null; const e = annualPeriodEnds(s, 'annualRev'), v = norm(s, 'annualRev'); return { newest: { end: e[0], revenue: v[0] }, oldest: { end: e[3], revenue: v[3] } }; };
  // Without both year ends the filter shows no growth at all, with a row or without one (growth3), so nothing can be said about the row either.
  const undated = (t) => { const y = years(t); return !!y && !(y.newest.end && y.oldest.end); };
  const growth = (table.growth || []).map((r) => {
    const read = r.listings.filter((t) => snaps.has(t)), noEnds = read.filter(undated), note = 'year ends missing, filter shows no growth';
    const on = r.listings.filter((t) => { const y = years(t); return y && R.refutedGrowth(t, y.newest, y.oldest, table); });
    const state = !read.length ? 'no packets read' : noEnds.length === read.length ? note : on.length === r.listings.length ? 'active' : on.length ? 'active for ' + on.join(', ') + ' only' : 'ended';
    return { caseId: r.caseId, firm: r.firm, listings: r.listings, end: r.newest.end, state: noEnds.length && state !== note ? `${state}; ${noEnds.join(', ')}: ${note}` : state };
  });
  // A business that left this year is gone from the last three years as soon as the next annual report is in, while the fourth stands as first filed.
  // So every firm of the table and of `looked` needs a look at its three-year growth once its new year has arrived.
  const watched = [...table.rows.map((r) => ({ tickers: r.listings, firm: r.firm, yearEnd: r.yearEnd })), ...(table.looked || []).map((l) => ({ tickers: [l.ticker], firm: l.ticker, yearEnd: l.end }))];
  const missing = watched.filter((f) => !f.tickers.some((t) => years(t)?.newest.end)).map((f) => f.firm);
  const growthOpen = watched.flatMap((f) => {
    const t = f.tickers.find((x) => years(x)?.newest.end), y = t && years(t); if (!y || !y.newest.end || Date.parse(y.newest.end) - Date.parse(f.yearEnd) <= R.SAME_PERIOD_DAYS * DAY) return [];
    const judged = [...(table.growth || []).filter((r) => r.listings.includes(t)).map((r) => r.newest.end), ...(table.growthLooked || []).filter((l) => l.ticker === t).map((l) => l.end)];
    return judged.some((e) => R.samePeriod(e, y.newest.end)) ? [] : [{ firm: f.firm, ticker: t, newest: y.newest, oldest: y.oldest }];
  });
  // A firm of the growth table whose newest year has moved on while its new oldest year still stands as first filed (Markel: 2023 on the old definition).
  for (const r of table.growth || []) {
    const t = r.listings.find((x) => snaps.has(x)), y = t && years(t), twice = [r.left && r.left.middleYear, ...((r.recast && r.recast.middleYears) || [])].filter(Boolean);
    if (!y || !y.newest.end || Date.parse(y.newest.end) - Date.parse(r.newest.end) <= R.SAME_PERIOD_DAYS * DAY || growthOpen.some((g) => r.listings.includes(g.ticker))) continue;
    const judged = [...table.growth.filter((g) => g.listings.includes(t)).map((g) => g.newest.end), ...(table.growthLooked || []).filter((l) => l.ticker === t).map((l) => l.end)];
    const printed = twice.filter((m) => R.samePeriod(m.end, y.oldest.end)), old = printed.some((m) => R.near(y.oldest.revenue, m.firstFiled)); // no amount in the row: nothing says which print it is
    if ((old || !printed.length) && !judged.some((e) => R.samePeriod(e, y.newest.end))) growthOpen.push({ firm: r.firm, ticker: t, newest: y.newest, oldest: y.oldest, oldBasis: old });
  }
  return { candidates: candidates(found, table), rows, growth, growthOpen, missing: [...new Set(missing)] };
}

async function main() {
  const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
  const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'external-data', f), 'utf8')), snaps = new Map(), want = new Set([...R.TABLE.rows, ...R.TABLE.growth].flatMap((r) => r.listings).concat(R.TABLE.looked.map((l) => l.ticker)));
  for (const d of arg('dirs', 'snapshots,snapshots-smallcap').split(',')) for (const t of want) {
    const f = path.resolve(ROOT, d, t + '.json'); if (!snaps.has(t) && fs.existsSync(f)) snaps.set(t, JSON.parse(fs.readFileSync(f, 'utf8')));
  }
  const day = arg('day', new Date().toISOString().slice(0, 10));
  const sec = read('fcf-ttm-sec.json').byCik; let seen = null;
  if (process.argv.includes('--scan')) {
    require('../lib/sec-user-agent.js').assertSecContact();
    const { secGet } = require('./fcf-ttm-overlay.js'), { RATE_DELAY_MS } = require('../lib/sec-rate-limit.js');
    seen = await scan(sec, async (cik) => { await new Promise((ok) => setTimeout(ok, RATE_DELAY_MS)); const a = await secGet(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`); return a.missing ? null : a.body.json(); });
  }
  if (seen && !seen.read) throw new Error(`no firm could be read (${seen.failed.length} failed); nothing can be said about sold businesses`);
  const out = report({ found: seen ? seen.found : {}, sec, vendor: read('fcf-ttm-vendor.json').byTicker, snaps, day }), m = (x) => (x === null ? 'not tagged' : (x / 1e6).toFixed(1));
  console.log(`Refuted figures, ${day}. Amounts in m USD.\n\n${seen ? `Not checked yet (${out.candidates.length} of ${seen.read} firms read): last year's months were printed anew` : 'Sold businesses not looked for (start with --scan)'}`);
  if (seen && seen.failed.length) console.log(`  not readable (${seen.failed.length}): ${seen.failed.join(', ')}`);
  for (const c of out.candidates) console.log(`  ${c.ticker}  to ${c.end}: revenue ${m(c.revenue)}, months of last year ${m(c.scope.gap)} lower (${(c.scope.share * 100).toFixed(1)} %), assets for sale at year end ${m(c.scope.heldAtYearEnd)}, now ${m(c.scope.heldNow)}${c.scope.yearRest < 0.75 ? '; the fiscal year seems to leave the business out already' : ''}`);
  console.log(`\nRows of the table (${out.rows.length})`);
  for (const r of out.rows) console.log(`  ${r.firm} [${r.listings.join(', ')}] to ${r.end}: ${r.state}${r.notes.length ? '; ' + r.notes.join('; ') : ''}`);
  console.log(`\nThree-year growth not checked yet (${out.growthOpen.length}): a business left or the revenue was defined anew, and the next annual report is in`);
  for (const g of out.growthOpen) console.log(`  ${g.firm} [${g.ticker}]: ${m(g.newest.revenue)} to ${g.newest.end} against ${m(g.oldest.revenue)} to ${g.oldest.end}${g.oldBasis ? ', which still stands as first filed, on the old basis' : g.oldBasis === false ? ', the row has no amounts to tell on which basis' : ''}`);
  if (out.missing.length) console.log(`\nNo packet or no year end in it, nothing said about the three-year growth of (${out.missing.length}): ${out.missing.join(', ')}`);
  console.log(`\nThree-year growth, rows of the table (${out.growth.length})`);
  for (const g of out.growth) console.log(`  ${g.firm} [${g.listings.join(', ')}] to ${g.end}: ${g.state}`);
}
if (require.main === module) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { report, scan };
