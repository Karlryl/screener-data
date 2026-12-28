#!/usr/bin/env node
'use strict';
/**
 * Fetches the Taiwan open datasets (TWSE + TPEx) into external-data/tw-openapi/<group>.json.
 * The services keep only the newest period, so this has to run regularly. Append-only per firm and
 * period (lib/tw-openapi.js). A dataset that cannot be fetched, is unreadable, shrunken or in another unit: its group is not
 * written and the exit is 1. After a failed download nothing more is asked but the monthly report of the other exchange. The monthly reports come first, and each
 * exchange's is written at once: it is served for a month only. Where no stored statement can show its unit, it waits for the statements of the same run.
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
// All downloads together. Below the limit of the step (exchange-quarters.yml), so that the run ends by itself and says what is missing.
const LIMIT_MS = 9 * 60000;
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

/** The stored group, or an empty one with the reason why the stored one must not be used.
 * @param {string} outDir folder of the stores
 * @param {string} g group
 * @returns {{store: object, fault: (string|null)}} fault: the group is neither read nor written */
function readStore(outDir, g) {
  const f = path.join(outDir, g + '.json');
  const store = T.emptyStore(g);
  if (!fs.existsSync(f)) {
    const others = GROUPS.filter((x) => fs.existsSync(path.join(outDir, x + '.json')));
    return { store, fault: others.length ? 'stored file is gone though others are there; bring it back from the history' : null };
  }
  let held, fault;
  try { held = JSON.parse(fs.readFileSync(f, 'utf8')); fault = T.storeFault(held, g); } catch (e) { fault = 'not readable: ' + e.message; }
  return fault ? { store, fault: 'stored file: ' + fault } : { store: held, fault: null };
}

/** The answer, or an error once the time is up. A request that hangs is left behind: main() ends the process.
 * @param {Promise} answer
 * @param {number} ms time left
 * @returns {Promise} the same answer */
function within(answer, ms) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('time limit of the run reached')), Math.max(0, ms)); });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

/** Run one fetch.
 * @param {{outDir: string, today: string, load: Function, limitMs: (number|undefined)}} o load(ds) resolves to the API answer; limitMs for all downloads together
 * @returns {Promise<object>} per part {added, revised, unchanged, written, rejected}
 * @throws {Error} names every part that was not written, and which were */
async function run({ outDir, today, load, limitMs = LIMIT_MS }) {
  const all = T.datasetList();
  // What is written together. A monthly report is served for one month only, so each exchange's stands alone and is written before anything else is asked.
  const parts = [...all.filter((ds) => ds.group === 'monthly').map((ds) => ({ name: 'monthly ' + ds.exchange, group: 'monthly', sets: [ds] })),
    ...GROUPS.filter((g) => g !== 'monthly').map((g) => ({ name: g, group: g, sets: all.filter((ds) => ds.group === g) }))];
  const partOf = (ds) => parts.find((p) => p.sets.includes(ds));
  const stores = {}, refused = Object.fromEntries(parts.map((p) => [p.name, []]));
  for (const g of GROUPS) {
    const { store, fault } = readStore(outDir, g);
    stores[g] = store;
    if (fault) for (const p of parts) if (p.group === g) refused[p.name].push(g + ': ' + fault);
  }

  const waiting = new Set(); // exchanges whose monthly report waits for the statements
  const parsed = [], until = Date.now() + limitMs;
  let failed = null;
  async function ask(ds) {
    const problems = refused[partOf(ds).name];
    // Stop at the first failure: do not keep asking a server that just refused. Only the monthly report of the other exchange, another server, is still worth a request, and the statements that report waits for (the first table asked of its server).
    const worth = ds.group === 'monthly' || (ds.id === ds.exchange + ':income:ci' && waiting.has(ds.exchange));
    if (failed && (!worth || Date.now() >= until)) {
      if (!problems.length) problems.push(ds.id + ' and more not asked after ' + failed.id);
      return;
    }
    let rows;
    try { rows = await within((async () => load(ds))(), until - Date.now()); } catch (e) { failed = ds; problems.push(ds.id + ': ' + e.message); return; }
    try { parsed.push({ ds, ...T.parseDataset(ds, rows, today, stores[ds.group].datasets[ds.id]?.sourceDate) }); } catch (e) { problems.push(ds.id + ': ' + e.message); }
  }

  // A small industry form is empty at the start of a season until its first firm files. That must
  // not block every other dataset, but only if the same exchange already shows the newer season.
  function rolledOver(ds, known) {
    if (!ds.form || ds.form === 'ci') return false;
    const main = parsed.find((p) => p.ds.exchange === ds.exchange && p.ds.group === ds.group && p.ds.form === 'ci');
    const newest = Object.keys(known.periods).sort().pop();
    return !!main && main.records.length > 0 && main.records.every((r) => r.period > newest);
  }

  /** Every table of a part against what is stored of itself. */
  function checkTables(part) {
    const problems = refused[part.name], store = stores[part.group];
    for (const { ds, records, rejected, noRemarks, sourceDate } of parsed.filter((p) => part.sets.includes(p.ds))) {
      if (noRemarks) console.log('::warning::[tw-openapi] ' + ds.id + ' has no column of remarks any more');
      if (rejected.length > Math.max(2, records.length * 0.01)) problems.push(ds.id + ': ' + rejected.length + ' rows rejected, e.g. ' + rejected[0]);
      const known = store.datasets[ds.id], moved = T.movedOn(store, ds, records);
      // Yesterday's answer must not replace today's. The same day is let in: a correction may come on it.
      if (sourceDate && known?.sourceDate && sourceDate < known.sourceDate) problems.push(ds.id + ': table of ' + sourceDate + ' is older than the stored one of ' + known.sourceDate);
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
          const before = known.periods[period], left = moved[period]?.size || 0;
          if (before && n + left < Math.floor(before * SHRINK_FLOOR)) problems.push(ds.id + ': ' + period + ' shrank from ' + before + ' to ' + n + ', ' + left + ' more moved on');
        }
      }
      problems.push(...[...T.blankFields(store, ds, records, SHRINK_FLOOR), ...T.ownUnit(store, ds, records)].map((x) => ds.id + ': ' + x));
    }
  }

  // Where today's table is refused for any reason, the newest stored states stand in, so that no unit check falls away with it.
  // Where nothing is stored either, today's table is the only yardstick left. Both markets together: the checks pair by ticker.
  const stored = (group, form) => Object.entries(stores[group].companies)
    .map(([ticker, periods]) => { const period = Object.keys(periods).sort().pop(); return { ticker, period, ...periods[period] }; }).filter((r) => !form || r.form === form);
  const of = (group, exchange, form) => {
    const p = parsed.filter((x) => x.ds.group === group && x.ds.exchange === exchange && (!form || x.ds.form === form));
    const now = p.flatMap((x) => x.records), held = p.length && !refused[partOf(p[0].ds).name].length ? [] : stored(group, form);
    return held.some((r) => r.ticker.endsWith(exchange === 'twse' ? '.TW' : '.TWO')) ? held : now;
  };
  const unitShown = (ex) => T.checkMonthlyUnit(of('income', ex, 'ci'), of('monthly', ex)).compared > 0;
  // The checks between two tables give their refusals back: one that is entered at once would swap today's table for the stored states in the check of the other exchange.
  function monthlyUnit(ex, names) {
    const monthly = T.checkMonthlyUnit(of('income', ex, 'ci'), of('monthly', ex));
    return monthly.median !== null && !(monthly.median > 0.5 && monthly.median < 2) ? names.map((n) => [n, ex + ': monthly revenue unit check, median ratio ' + monthly.median]) : [];
  }
  function capitalUnit(ex) {
    const share = T.checkShareCapitalUnit(of('balance', ex, 'ci'), of('company', ex));
    return share.compared && share.within5pct / share.compared < 0.9 ? ['balance', 'company'].map((n) => [n, ex + ': share capital unit check ' + share.within5pct + '/' + share.compared]) : [];
  }
  const refuse = (list) => { for (const [n, text] of list) refused[n].push(text); };

  const result = {};
  function write({ name, group: g, sets }) {
    if (refused[name].length) return;
    const store = structuredClone(stores[g]);
    const total = { added: 0, revised: 0, unchanged: 0, written: false, rejected: [] };
    let newer = false; // a confirmed newer print day is kept without a changed value: it is what tells an older answer
    for (const { ds, records, rejected, sourceDate } of parsed.filter((p) => sets.includes(p.ds))) {
      const c = T.mergeRecords(store, records, today);
      total.added += c.added; total.revised += c.revised; total.unchanged += c.unchanged;
      total.rejected.push(...[...rejected, ...c.kept].map((r) => ds.id + ' ' + r));
      const known = store.datasets[ds.id] || { periods: {} };
      const periods = { ...known.periods };
      for (const r of records) periods[r.period] = Math.max(periods[r.period] || 0, records.filter((x) => x.period === r.period).length);
      store.datasets[ds.id] = { periods, sourceDate: sourceDate || known.sourceDate || null };
      if (store.datasets[ds.id].sourceDate !== (known.sourceDate || null)) newer = true;
    }
    const lost = T.lostStates(stores[g], store);
    if (lost.length) { refused[name].push(g + ': ' + lost.length + ' stored states would be lost, e.g. ' + lost[0]); return; }
    const attribution = T.attributionOf(g, today.slice(0, 4)), renamed = store.attribution !== attribution;
    store.attribution = attribution;
    if (total.added || total.revised || newer || renamed || !fs.existsSync(path.join(outDir, g + '.json'))) {
      fs.mkdirSync(outDir, { recursive: true });
      writeFileAtomic(path.join(outDir, g + '.json'), T.serialiseStore(store));
      total.written = true;
    }
    stores[g] = store;
    result[name] = total;
  }

  const monthly = parts.filter((p) => p.group === 'monthly'), rest = parts.filter((p) => p.group !== 'monthly');
  // On the very first run nothing stored could tell a changed unit, nor can it without a usable store of the statements: then the monthly reports wait for the statements.
  const first = !Object.keys(stores.monthly.companies).length;
  for (const p of monthly) {
    await ask(p.sets[0]);
    checkTables(p);
    const ex = p.sets[0].exchange;
    if (!refused[p.name].length && (first || !unitShown(ex))) waiting.add(ex);
    else { refuse(monthlyUnit(ex, [p.name])); write(p); }
  }
  for (const ds of all) if (ds.group !== 'monthly') await ask(ds);
  for (const p of rest) checkTables(p);
  // Either of the two tables may have changed its unit, so neither is written, unless one is already.
  const late = monthly.filter((p) => waiting.has(p.sets[0].exchange));
  refuse([...['twse', 'tpex'].flatMap((ex) => [...capitalUnit(ex), ...monthlyUnit(ex, waiting.has(ex) ? ['income', 'monthly ' + ex] : ['income'])]),
    ...[...waiting].filter((ex) => !unitShown(ex)).map((ex) => ['monthly ' + ex, ex + ': monthly revenue not checked, no statement figures stored or loaded'])]);
  for (const p of [...late, ...rest]) write(p);

  for (const { ds, sourceDate } of parsed) {
    if (sourceDate && (Date.parse(today) - Date.parse(sourceDate)) / 86400000 > STANDS_STILL_DAYS) console.log('::warning::[tw-openapi] ' + ds.id + ' still carries the table of ' + sourceDate);
  }
  const bad = parts.filter((p) => refused[p.name].length);
  if (bad.length) {
    throw new Error((bad.length === parts.length ? 'nothing written' : 'not written: ' + bad.map((p) => p.name).join(', ') + '; kept: ' + parts.filter((p) => result[p.name]).map((p) => p.name).join(', '))
      + '\n  ' + [...new Set(bad.flatMap((p) => refused[p.name]))].join('\n  ')
      // A refusal of thirty days must not read like one of today.
      + '\n  newest stored table: ' + bad.map((p) => p.name + ' ' + (p.sets.map((ds) => stores[p.group].datasets[ds.id]?.sourceDate || '').sort().pop() || 'none')).join(', '));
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
