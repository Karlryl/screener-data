#!/usr/bin/env node
'use strict';
/**
 * scripts/refuted-figures-report.js: what a person has to look at in configs/refuted-figures.json (dates and steps: docs/refuted-figures.md).
 * Reads the packets of a data day. Writes nothing and is no gate. The daily run never calls it.
 *   node scripts/refuted-figures-report.js [--dirs=snapshots,snapshots-smallcap]
 */
const fs = require('node:fs');
const path = require('node:path');
const R = require('../lib/refuted-figures.js');
const { annualPeriodEnds } = require('../lib/annual-pairs.js');
const { norm } = require('../src/scoring/snapshot.js');
const ROOT = path.join(__dirname, '..');
const DAY = 86400000;

/**
 * @param {{snaps:Map<string,object>, table?:object}} input packets by ticker.
 * @returns {{growth:object[], growthOpen:object[], missing:string[]}} missing: firms of both lists without any packet, nothing is said about them.
 */
function report({ snaps, table = R.TABLE }) {
  const years = (t) => { const s = snaps.get(t); if (!s) return null; const e = annualPeriodEnds(s, 'annualRev'), v = norm(s, 'annualRev'); return { newest: { end: e[0], revenue: v[0] }, oldest: { end: e[3], revenue: v[3] } }; };
  const growth = table.growth.map((r) => {
    const on = r.listings.filter((t) => { const y = years(t); return y && R.refutedGrowth(t, y.newest, y.oldest, table); });
    return { caseId: r.caseId, firm: r.firm, listings: r.listings, end: r.newest.end, state: !r.listings.some((t) => snaps.has(t)) ? 'no packets read' : on.length === r.listings.length ? 'active' : on.length ? 'active for ' + on.join(', ') + ' only' : 'ended' };
  });
  /** The years of a packet once its newest year is later than `end` and no person has judged that new year; else null. */
  const moved = (t, end) => {
    const y = years(t); if (!y || !y.newest.end || Date.parse(y.newest.end) - Date.parse(end) <= R.SAME_PERIOD_DAYS * DAY) return null;
    const judged = [...table.growth.filter((r) => r.listings.includes(t)).map((r) => r.newest.end), ...table.growthLooked.filter((l) => l.ticker === t).map((l) => l.end)];
    return judged.some((e) => R.samePeriod(e, y.newest.end)) ? null : y;
  };
  // A business that left this year is gone from the last three years as soon as the next annual report is in, while the fourth stands as first filed.
  // So every firm of `growthWatch` needs a look at its three-year growth once its new year has arrived.
  const watched = table.growthWatch.flatMap((f) => { const t = f.listings.find((x) => snaps.has(x)), y = t && moved(t, f.yearEnd); return y ? [{ firm: f.firm, ticker: t, ...y, why: f.why }] : []; });
  // A row ends with the next annual report because the year that then is the oldest was printed anew. Where the packet still holds that year in another
  // amount (Markel: 2023 and 2024 on the old definition), the new growth compares two bases again.
  const stale = table.growth.flatMap((r) => {
    const printed = [...(r.left && r.left.middleYear ? [r.left.middleYear] : []), ...table.growthReprinted.filter((p) => p.caseId === r.caseId).flatMap((p) => p.years)];
    return r.listings.flatMap((t) => {
      const y = moved(t, r.newest.end), p = y && printed.find((x) => R.samePeriod(x.end, y.oldest.end));
      return p && !R.near(y.oldest.revenue, p.nowFiled) ? [{ firm: r.firm, ticker: t, ...y, why: `the oldest year is not on the new basis, the newest report prints ${(p.nowFiled / 1e6).toFixed(1)} for it` }] : [];
    });
  });
  const missing = [...table.growth, ...table.growthWatch].filter((f) => !f.listings.some((t) => snaps.has(t))).map((f) => f.firm);
  return { growth, growthOpen: [...watched, ...stale], missing: [...new Set(missing)] };
}

function main() {
  const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
  const snaps = new Map(), want = new Set([...R.TABLE.growth, ...R.TABLE.growthWatch].flatMap((r) => r.listings));
  for (const d of arg('dirs', 'snapshots,snapshots-smallcap').split(',')) for (const t of want) {
    const f = path.resolve(ROOT, d, t + '.json'); if (!snaps.has(t) && fs.existsSync(f)) snaps.set(t, JSON.parse(fs.readFileSync(f, 'utf8')));
  }
  if (!snaps.size) throw new Error('no packets found, nothing can be said about any row (--dirs=<folder of packets>)');
  const out = report({ snaps }), m = (x) => (typeof x === 'number' ? (x / 1e6).toFixed(1) : 'no amount');
  console.log('Refuted three-year growths. Amounts in m USD.');
  if (out.missing.length) console.log(`\nNo packet, nothing said about (${out.missing.length}): ${out.missing.join(', ')}`);
  console.log(`\nThree-year growth not checked yet (${out.growthOpen.length}): the next annual report is in`);
  for (const g of out.growthOpen) console.log(`  ${g.firm} [${g.ticker}]: ${m(g.newest.revenue)} to ${g.newest.end} against ${m(g.oldest.revenue)} to ${g.oldest.end}; ${g.why}`);
  console.log(`\nThree-year growth, rows of the table (${out.growth.length})`);
  for (const g of out.growth) console.log(`  ${g.firm} [${g.listings.join(', ')}] to ${g.end}: ${g.state}`);
}
if (require.main === module) try { main(); } catch (e) { console.error(e.message); process.exitCode = 1; }
module.exports = { report };
