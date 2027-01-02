#!/usr/bin/env node
'use strict';
/**
 * Shadow comparison for a frozen day: newest stored Taiwan income statement (cumulative from
 * 1 January) against (a) external-data/exchange-quarters/tw.json (MOPS, revenue only) and (b) the
 * snapshots (vendor values, comparison only, never an input). Changes nothing.
 *
 *   node scripts/tw-openapi-shadow-report.js --live <export dir with full/ smallcap/> --snapshots <dir>
 *     [--store DIR] [--mops FILE] [--out FILE] [--sample SEED]
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const TOLERANCE = 0.01;
const TW_TICKER = /\.TWO?$/;

// Every Taiwan ticker in any exported ranked list, with the boards it appears on.
function boardFirms(live) {
  const found = new Map();
  for (const d of ['full', 'smallcap']) {
    const dir = path.join(live, d);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      const walk = (o) => {
        if (Array.isArray(o)) o.forEach(walk);
        else if (o && typeof o === 'object') {
          const t = o.ticker || o.t;
          if (typeof t === 'string' && TW_TICKER.test(t)) {
            if (!found.has(t)) found.set(t, new Set());
            found.get(t).add(d + '/' + f.replace(/\.json$/, ''));
          } else Object.values(o).forEach(walk);
        }
      };
      walk(readJson(path.join(dir, f)));
    }
  }
  return found;
}

/** Seeded draw: 1 financial first, then up to 3 .TWO, then the rest, all in one shuffled order.
 * @param {string[]} tickers board tickers
 * @param {Set<string>} financial tickers counting as financial
 * @param {number} seed
 * @returns {string[]} 10 tickers */
function drawSample(tickers, financial, seed) {
  let a = seed >>> 0;
  const rnd = () => { // mulberry32
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const order = [...tickers].sort();
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const out = order.filter((t) => financial.has(t)).slice(0, 1);
  const twoNeeded = () => 3 - out.filter((t) => t.endsWith('.TWO')).length;
  for (const t of order) if (t.endsWith('.TWO') && !out.includes(t) && twoNeeded() > 0) out.push(t);
  for (const t of order) if (out.length < 10 && !out.includes(t)) out.push(t);
  return out;
}

// Vendor cumulative value of the year in thousand TWD: the sum of its single quarters, converted back
// with the rate the snapshot itself records. Anything else is "not comparable".
function vendorYtd(snap, field, year, quarter) {
  const m = snap.meta || {};
  const periods = m.statementPeriods && m.statementPeriods[field];
  const values = snap.timeseries && snap.timeseries[field];
  if (!periods || !values) return { why: 'snapshot has no ' + field };
  let rate = 1;
  if (m.fxConverted) {
    if (m.reportingCurrencyOriginal !== 'TWD' || !(m.fxRateApplied > 0)) return { why: 'snapshot currency ' + m.reportingCurrencyOriginal };
    rate = m.fxRateApplied;
  } else if (m.reportingCurrency !== 'TWD') return { why: 'snapshot currency ' + m.reportingCurrency };
  let sum = 0;
  for (let q = 1; q <= quarter; q++) {
    const end = year + '-' + ['03-31', '06-30', '09-30', '12-31'][q - 1];
    const i = periods.findIndex((p) => p && p.end === end && p.duration === '3M');
    const cell = i < 0 ? null : values[i];
    const v = cell && typeof cell === 'object' ? cell.value : cell;
    if (!Number.isFinite(v)) return { why: 'snapshot lacks the quarter ending ' + end };
    if (periods[i].currency !== 'TWD') return { why: 'snapshot quarter currency ' + periods[i].currency };
    sum += v;
  }
  return { value: sum / rate / 1000, newestEnd: periods[0] && periods[0].end };
}

// Cumulative revenue of the MOPS store (thousand TWD) for the same period.
function mopsYtd(company, year, quarter) {
  const roc = year - 1911;
  const list = company && company.seasons && company.seasons[roc + 'Q' + quarter];
  if (!list || !list.length) return { why: 'not in tw.json for ' + roc + 'Q' + quarter };
  const label = roc + '年01月01日至' + roc + '年' + ['03月31日', '06月30日', '09月30日', '12月31日'][quarter - 1];
  const col = list[list.length - 1].columns.find(([c]) => c === label);
  return col && Number.isFinite(col[1]) ? { value: col[1] } : { why: 'tw.json has no cumulative column' };
}

const agree = (official, other) => Math.abs(other - official) <= TOLERANCE * Math.abs(official);

function build({ store, mops, firms, snapshots }) {
  const report = { boardFirms: firms.size, listed: 0, otc: 0, covered: { revenue: 0, netIncome: 0 }, missing: [], compare: {}, disagreements: [] };
  const tally = (name, ticker, field, end, official, other) => {
    const c = report.compare[name + ' ' + field] || (report.compare[name + ' ' + field] = { agree: 0, disagree: 0, notComparable: 0, why: {} });
    if (other.why || official === undefined) {
      const why = official === undefined ? 'no official value' : other.why;
      c.notComparable++; c.why[why] = (c.why[why] || 0) + 1;
    } else if (agree(official, other.value)) c.agree++;
    else {
      c.disagree++;
      report.disagreements.push({ ticker, against: name, field, periodEnd: end, official, other: Math.round(other.value),
        diffPct: official ? Math.round((other.value / official - 1) * 1000) / 10 : null, boards: [...firms.get(ticker)] });
    }
  };
  for (const ticker of [...firms.keys()].sort()) {
    report[ticker.endsWith('.TWO') ? 'otc' : 'listed']++;
    const periods = store.companies[ticker];
    const period = periods && Object.keys(periods).sort().pop();
    if (!period) { report.missing.push({ ticker, why: 'not in the official income datasets' }); continue; }
    const e = periods[period];
    const year = +period.slice(0, 4), quarter = +period.slice(5);
    // Fixed in advance: the parent's share where printed, else the total (no minority split).
    const net = e.v.netIncomeParent !== undefined ? e.v.netIncomeParent : e.v.netIncome;
    for (const [field, value] of [['revenue', e.v.revenue], ['netIncome', net]]) {
      if (value !== undefined) report.covered[field]++;
      else report.missing.push({ ticker, field, why: (e.gaps && e.gaps[field]) || 'not stored', form: e.form });
    }
    const file = path.join(snapshots, ticker + '.json');
    const snap = fs.existsSync(file) ? readJson(file) : null;
    const vendor = (field) => (snap ? vendorYtd(snap, field, year, quarter) : { why: 'no snapshot' });
    tally('tw.json', ticker, 'revenue', e.end, e.v.revenue, mopsYtd(mops.companies[ticker], year, quarter));
    tally('snapshot', ticker, 'revenue', e.end, e.v.revenue, vendor('revenueQ'));
    tally('snapshot', ticker, 'netIncome', e.end, net, vendor('netIncomeQ'));
  }
  return report;
}

function main(argv) {
  const arg = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
  const live = arg('--live'), snapshots = arg('--snapshots');
  if (!live || !snapshots) throw new Error('--live and --snapshots are required');
  const store = readJson(path.join(arg('--store', path.join(ROOT, 'external-data', 'tw-openapi')), 'income.json'));
  const mops = readJson(arg('--mops', path.join(ROOT, 'external-data', 'exchange-quarters', 'tw.json')));
  const firms = boardFirms(live);
  const seed = arg('--sample');
  if (seed) {
    const financial = new Set([...firms.keys()].filter((t) => [...firms.get(t)].some((b) => b.endsWith('/financials'))));
    console.log(JSON.stringify(drawSample([...firms.keys()], financial, +seed)));
    return;
  }
  const report = build({ store, mops, firms, snapshots });
  if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(report, null, 1));
  const { disagreements, missing, ...head } = report;
  console.log(JSON.stringify(head, null, 1));
  console.log('missing (' + missing.length + '):');
  for (const m of missing) console.log('  ' + m.ticker + ' ' + (m.field || 'all') + ': ' + m.why + (m.form ? ' [' + m.form + ']' : ''));
  console.log('disagreements (' + disagreements.length + '):');
  for (const d of disagreements) console.log('  ' + d.ticker + ' ' + d.field + ' vs ' + d.against + ' to ' + d.periodEnd + ': official ' + d.official + ', other ' + d.other + ' (' + d.diffPct + ' %)');
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { drawSample, vendorYtd, mopsYtd, build };
