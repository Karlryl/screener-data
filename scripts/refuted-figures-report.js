#!/usr/bin/env node
'use strict';
/**
 * scripts/refuted-figures-report.js: what a person has to look at in configs/refuted-figures.json (dates and steps: docs/refuted-figures.md).
 * Reads the committed SEC store, the Yahoo store and, where present, the packets. Changes nothing and always exits 0: it is no gate.
 *   node scripts/refuted-figures-report.js [--dirs=snapshots,snapshots-smallcap] [--day=2027-02-01]
 */
const fs = require('node:fs');
const path = require('node:path');
const R = require('../lib/refuted-figures.js');
const { candidates } = require('../lib/scope-detect.js');
const ROOT = path.join(__dirname, '..');
const DAY = 86400000, REPORT_DUE_DAYS = 120; // the next quarter ends about 90 days later and is published some weeks after that

/**
 * @param {{sec:object, vendor:object, snaps:Map<string,object>, day:string, table?:object}} input stores (byCik, byTicker), packets by ticker, run day.
 * @returns {{candidates:object[], rows:object[], unread:number}}
 */
function report({ sec, vendor, snaps, day, table = R.TABLE }) {
  const rows = table.rows.map((r) => {
    const e = r.cik && sec[r.cik], last = r.yearLeg ? r.yearLeg.until : r.end, notes = [];
    const passed = (d) => !!d && Date.parse(d) - Date.parse(last) > (r.yearLeg ? -1 : 1) * R.SAME_PERIOD_DAYS * DAY;
    const still = [];
    for (const t of r.listings) {
      const v = vendor[t], s = snaps.get(t);
      if (v && v.ok && R.samePeriod(v.end, r.end) && R.near(v.revenue, r.revenue)) still.push(t + ' (Yahoo row)');
      if (!s) { if (snaps.size) notes.push(t + ': no packet'); continue; }
      const end = s.timeseries && s.timeseries.revenueQEnds && s.timeseries.revenueQEnds[0], rev = s.metrics && s.metrics.revenueTTM && s.metrics.revenueTTM.value;
      if (!end || typeof rev !== 'number') notes.push(t + ': packet without quarter end or revenue, its ratios are not judged');
      else if (R.samePeriod(String(end).slice(0, 10), r.end) && R.near(rev, r.revenue)) still.push(t + ' (packet)');
    }
    const next = passed(e && e.end), state = next ? (still.length ? 'new report, old sum still in ' + still.join(', ') : 'ended')
      : Date.parse(day) - Date.parse(last) > REPORT_DUE_DAYS * DAY ? 'no newer report, look why' : Date.parse(day) - Date.parse(last) > 30 * DAY ? 'ends with the next report' : 'active';
    if (e && e.ok && next && e.scope) notes.push('the new sum mixes two bases again');
    return { caseId: r.caseId, firm: r.firm, listings: r.listings, end: r.end, secEnd: e ? e.end || null : null, state, notes };
  });
  return { candidates: candidates(sec, table), rows, unread: Object.values(sec).filter((e) => e && e.ok && e.scope === undefined).length };
}

function main() {
  const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
  const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'external-data', f), 'utf8')), snaps = new Map(), want = new Set(R.TABLE.rows.flatMap((r) => r.listings));
  for (const d of arg('dirs', 'snapshots,snapshots-smallcap').split(',')) for (const t of want) {
    const f = path.resolve(ROOT, d, t + '.json'); if (!snaps.has(t) && fs.existsSync(f)) snaps.set(t, JSON.parse(fs.readFileSync(f, 'utf8')));
  }
  const day = arg('day', new Date().toISOString().slice(0, 10));
  const out = report({ sec: read('fcf-ttm-sec.json').byCik, vendor: read('fcf-ttm-vendor.json').byTicker, snaps, day }), m = (x) => (x === null ? 'not tagged' : (x / 1e6).toFixed(1));
  console.log(`Refuted figures, ${day}. Amounts in m USD.\n\nNot checked yet (${out.candidates.length}): last year's months were printed anew`);
  for (const c of out.candidates) console.log(`  ${c.ticker}  to ${c.end}: revenue ${m(c.revenue)}, months of last year ${m(c.scope.gap)} lower (${(c.scope.share * 100).toFixed(1)} %), assets for sale at year end ${m(c.scope.heldAtYearEnd)}, now ${m(c.scope.heldNow)}${c.scope.yearRest < 0.75 ? '; the fiscal year seems to leave the business out already' : ''}`);
  console.log(`\nRows of the table (${out.rows.length})`);
  for (const r of out.rows) console.log(`  ${r.firm} [${r.listings.join(', ')}] to ${r.end}: ${r.state}${r.notes.length ? '; ' + r.notes.join('; ') : ''}`);
  if (out.unread) console.log(`\n${out.unread} firms were last read before 28.12.2026 and carry no hint yet.`);
}
if (require.main === module) main();
module.exports = { report };
