#!/usr/bin/env node
'use strict';
/**
 * Fetches the Taiwan open datasets (TWSE + TPEx) into external-data/tw-openapi/<group>.json.
 * The services keep only the newest period, so this has to run regularly. Append-only per firm and
 * period (lib/tw-openapi.js). A dataset that cannot be fetched, is unreadable or shrunken: its group is not written and the
 * exit is 1. After a failed download nothing more is asked. The monthly reports come first and are kept: each is served for a
 * month only.
 *
 *   node scripts/fetch-tw-openapi.js [--out DIR] [--raw DIR (read saved answers, no network)] [--save-raw DIR]
 *
 * All listed and OTC firms are kept, not only the screener's universe: the universe changes and a
 * missed period cannot be fetched again. Only the needed columns are stored.
 */
const fs = require('fs');
const path = require('path');
const T = require('../lib/tw-openapi.js');
const { fetchJson } = require('../lib/fetch-retry.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

const GROUPS = ['income', 'balance', 'monthly', 'company'];
const PAUSE_MS = 1500;
// First run only (afterwards the stored counts are the yardstick). Measured 22.12.2026:
// listed 1071 income / 1081 register rows, OTC 903 / 903.
const FIRST_MIN = { twse: 950, tpex: 800 };
const SHRINK_FLOOR = 0.9;
// The register is dated daily, the statements almost daily, the monthly reports once a month.
const STANDS_STILL_DAYS = 40;
const fileName = (ds) => ds.id.replace(/:/g, '_') + '.json';

/** The sources date their answers in Taiwan time (UTC+8, no summer time).
 * @param {Date} now
 * @returns {string} YYYY-MM-DD */
const taipeiDate = (now) => new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);

/** Run one fetch.
 * @param {{outDir: string, today: string, load: Function}} o load(ds) resolves to the API answer
 * @returns {Promise<object>} per group {added, revised, unchanged, written, rejected}
 * @throws {Error} names every group that was not written, and which were */
async function run({ outDir, today, load }) {
  const stores = {};
  for (const g of GROUPS) {
    const f = path.join(outDir, g + '.json');
    stores[g] = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {
      schemaVersion: 1, group: g,
      unit: g === 'company' ? 'shares; paidInCapitalTwd in TWD' : 'thousand TWD',
      datasets: {}, companies: {},
    };
  }

  const parsed = [];
  const refused = Object.fromEntries(GROUPS.map((g) => [g, []]));
  const all = T.datasetList(), monthlyFirst = [...all.filter((ds) => ds.group === 'monthly'), ...all.filter((ds) => ds.group !== 'monthly')];
  let failed = null;
  for (const ds of monthlyFirst) {
    // Stop at the first failure: do not keep asking a server that just refused.
    if (failed) { if (!refused[ds.group].length) refused[ds.group].push(ds.id + ' and more not asked after ' + failed); continue; }
    let rows;
    try { rows = await load(ds); } catch (e) { failed = ds.id; refused[ds.group].push(ds.id + ': ' + e.message); continue; }
    try { parsed.push({ ds, ...T.parseDataset(ds, rows, today) }); } catch (e) { refused[ds.group].push(ds.id + ': ' + e.message); }
  }

  // A small industry form is empty at the start of a season until its first firm files. That must
  // not block every other dataset, but only if the same exchange already shows the newer season.
  function rolledOver(ds, known) {
    if (!ds.form || ds.form === 'ci') return false;
    const main = parsed.find((p) => p.ds.exchange === ds.exchange && p.ds.group === ds.group && p.ds.form === 'ci');
    const newest = Object.keys(known.periods).sort().pop();
    return !!main && main.records.length > 0 && main.records.every((r) => r.period > newest);
  }

  for (const { ds, records, rejected } of parsed) {
    const problems = refused[ds.group];
    if (rejected.length > Math.max(2, records.length * 0.01)) problems.push(ds.id + ': ' + rejected.length + ' rows rejected, e.g. ' + rejected[0]);
    const known = stores[ds.group].datasets[ds.id];
    const counts = {};
    for (const r of records) counts[r.period] = (counts[r.period] || 0) + 1;
    const big = ds.form === 'ci' || ds.form === null;
    if (!known) {
      if (big && records.length < FIRST_MIN[ds.exchange]) problems.push(ds.id + ': only ' + records.length + ' firms');
    } else if (!records.length && Object.keys(known.periods).length && !rolledOver(ds, known)) {
      problems.push(ds.id + ': empty, held rows before');
    } else {
      // A new period starts with the early filers only, so compare like with like.
      for (const [period, n] of Object.entries(counts)) {
        const before = known.periods[period];
        if (before && n < Math.floor(before * SHRINK_FLOOR)) problems.push(ds.id + ': ' + period + ' shrank from ' + before + ' to ' + n);
      }
    }
  }

  for (const { ds, records } of parsed) refused[ds.group].push(...T.blankFields(stores[ds.group], ds, records, SHRINK_FLOOR).map((x) => ds.id + ': ' + x));

  // Where today's table is refused for any reason, the newest stored states stand in, so that no unit check falls away with it.
  // Both markets together: the checks pair by ticker.
  const stored = (group, form) => Object.entries(stores[group].companies)
    .map(([ticker, periods]) => { const period = Object.keys(periods).sort().pop(); return { ticker, period, ...periods[period] }; }).filter((r) => !form || r.form === form);
  const of = (group, exchange, form) => {
    const p = parsed.filter((x) => x.ds.group === group && x.ds.exchange === exchange && (!form || x.ds.form === form));
    return p.length && !refused[group].length ? p.flatMap((x) => x.records) : stored(group, form);
  };
  // Either of the two tables may have changed its unit, so neither is written.
  const both = (a, b, text) => { refused[a].push(text); refused[b].push(text); };
  for (const ex of ['twse', 'tpex']) {
    const share = T.checkShareCapitalUnit(of('balance', ex, 'ci'), of('company', ex));
    if (share.compared && share.within5pct / share.compared < 0.9) both('balance', 'company', ex + ': share capital unit check ' + share.within5pct + '/' + share.compared);
    const monthly = T.checkMonthlyUnit(of('income', ex, 'ci'), of('monthly', ex));
    if (monthly.median !== null && !(monthly.median > 0.5 && monthly.median < 2)) both('income', 'monthly', ex + ': monthly revenue unit check, median ratio ' + monthly.median);
  }
  for (const { ds, sourceDate } of parsed) {
    if (sourceDate && (Date.parse(today) - Date.parse(sourceDate)) / 86400000 > STANDS_STILL_DAYS) console.log('::warning::[tw-openapi] ' + ds.id + ' still carries the table of ' + sourceDate);
  }

  const result = {};
  for (const g of GROUPS.filter((x) => !refused[x].length)) {
    const store = stores[g], before = structuredClone(store);
    const total = { added: 0, revised: 0, unchanged: 0, written: false, rejected: [] };
    for (const { ds, records, rejected, sourceDate } of parsed.filter((p) => p.ds.group === g)) {
      const c = T.mergeRecords(store, records, today);
      total.added += c.added; total.revised += c.revised; total.unchanged += c.unchanged;
      total.rejected.push(...rejected.map((r) => ds.id + ' ' + r));
      const known = store.datasets[ds.id] || { periods: {} };
      const periods = { ...known.periods };
      for (const r of records) periods[r.period] = Math.max(periods[r.period] || 0, records.filter((x) => x.period === r.period).length);
      store.datasets[ds.id] = { periods, sourceDate: sourceDate || known.sourceDate || null };
    }
    const lost = T.lostStates(before, store);
    if (lost.length) { refused[g].push(g + ': ' + lost.length + ' stored states would be lost, e.g. ' + lost[0]); continue; }
    const attribution = T.attributionOf(g, today.slice(0, 4)), renamed = store.attribution !== attribution;
    store.attribution = attribution;
    if (total.added || total.revised || renamed || !fs.existsSync(path.join(outDir, g + '.json'))) {
      fs.mkdirSync(outDir, { recursive: true });
      writeFileAtomic(path.join(outDir, g + '.json'), T.serialiseStore(store));
      total.written = true;
    }
    result[g] = total;
  }
  const bad = GROUPS.filter((g) => refused[g].length);
  if (bad.length) {
    throw new Error((bad.length === GROUPS.length ? 'nothing written' : 'not written: ' + bad.join(', ') + '; kept: ' + Object.keys(result).join(', '))
      + '\n  ' + [...new Set(bad.flatMap((g) => refused[g]))].join('\n  ')
      // A refusal of thirty days must not read like one of today.
      + '\n  newest stored table: ' + bad.map((g) => g + ' ' + (Object.values(stores[g].datasets).map((d) => d.sourceDate || '').sort().pop() || 'none')).join(', '));
  }
  return result;
}

async function main(argv) {
  const arg = (n) => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; };
  const rawDir = arg('--raw'), saveDir = arg('--save-raw');
  const outDir = arg('--out') || path.join(__dirname, '..', 'external-data', 'tw-openapi');
  const today = arg('--today') || taipeiDate(new Date());
  const load = async (ds) => {
    if (rawDir) return JSON.parse(fs.readFileSync(path.join(rawDir, fileName(ds)), 'utf8'));
    const rows = await fetchJson(ds.url, {
      pauseMs: PAUSE_MS, versuche: 3, timeoutMs: 90000,
      headers: { 'User-Agent': 'open-data-archive/1.0', Accept: 'application/json' },
    });
    if (saveDir) { fs.mkdirSync(saveDir, { recursive: true }); fs.writeFileSync(path.join(saveDir, fileName(ds)), JSON.stringify(rows)); }
    return rows;
  };
  const result = await run({ outDir, today, load });
  for (const [g, r] of Object.entries(result)) {
    console.log('[tw-openapi] ' + g + ': added ' + r.added + ', revised ' + r.revised + ', unchanged ' + r.unchanged + ', rejected ' + r.rejected.length + (r.written ? ', written' : ''));
    for (const x of r.rejected.slice(0, 5)) console.log('    rejected ' + x);
  }
}

if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error('::error::[tw-openapi] ' + e.message); process.exit(1); });

module.exports = { run, taipeiDate };
