#!/usr/bin/env node
'use strict';
/**
 * scripts/write-tw-official-view.js: writes and checks the list of Taiwan listings with official figures only (W17, Taiwan). Offline, from the stored open data. Rules: docs/w17/taiwan-ansicht.md.
 *
 *   node scripts/write-tw-official-view.js write --universe <filter/universum.json> --as-of <day> --out <file.json> [--data <external-data>]
 *   node scripts/write-tw-official-view.js check --universe <filter/universum.json> --file <file.json> [--data <external-data>]
 * Days are days in Taiwan, like those in the stores; --today <day> stands in for the clock.
 */
const fs = require('node:fs'), path = require('node:path');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { guardTerms } = require('../lib/guard-terms.js');
const { buildTaiwanView, SCHEMA } = require('../lib/tw-official-view.js');
const { taipeiDate } = require('./fetch-tw-openapi.js');

/** A list older than this is not to be published again: the builder has stopped, and a newer report may be out. */
const MOST_DAYS_BEHIND = 5;
const UNGUARDED = '[tw-official-view] guarded terms not checked, none configured';
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const load = (dir) => ({ ...Object.fromEntries([['income', 'income'], ['monthly', 'monthly'], ['company', 'company'], ['archive', 'half-year']].map(([k, f]) => [k, json(path.join(dir, 'tw-openapi', f + '.json'))])), printed: json(path.join(dir, 'exchange-quarters', 'tw.json')) });
/** Taiwan listings on the boards. @param {{rows: object[]}} universe filter/universum.json. @returns {string[]} Tickers. */
const boardListings = (universe) => universe.rows.filter((r) => r.b && /\.TWO?$/.test(r.t)).map((r) => r.t);

/** Reasons not to publish. @param {string} text The file. @param {string[]} tickers Board listings. @param {object} data The stores. @param {string} today The day of the check, never one from the file. @param {string[]} [terms] Guarded terms. @returns {string[]} Empty when it is good. */
function viewErrors(text, tickers, data, today, terms = guardTerms()) {
  let view;
  try { view = JSON.parse(text); } catch { return ['no JSON']; }
  if (view?.schema !== SCHEMA || !Array.isArray(view.rows)) return ['schema'];
  if (!tickers.length) return ['no Taiwan listing on the boards'];
  const out = [];
  if (JSON.stringify(buildTaiwanView({ ...data, tickers, asOf: view.asOf, generatedAt: view.generatedAt })) !== JSON.stringify(view)) out.push('the list is not what the stores give');
  const behind = (Date.parse(today) - Date.parse(view.asOf)) / 86400000, newest = [...text.matchAll(/"sourceDate":"([^"]+)"/g)].map((m) => m[1]).sort().pop();
  if (!(behind >= 0)) out.push('the list is of a day to come');
  if (behind > MOST_DAYS_BEHIND) out.push('the list is ' + behind + ' days old');
  if (newest > view.asOf) out.push('the list is of ' + view.asOf + ', a figure in it of ' + newest);
  if (view.rows.length < 0.5 * tickers.length) out.push('only ' + view.rows.length + ' of ' + tickers.length + ' listings');
  if (terms.some((t) => text.toLowerCase().includes(t))) out.push('a guarded term');
  return out;
}

/** A list without any growth is allowed, but it must not look like a good one: prints that no longer fit give the same picture. @param {{rows: object[], counts: object}} view The list. @returns {string[]} Lines for the log. */
const noGrowth = (view) => (view.rows.length && !view.counts.withGrowth ? ['::warning::[tw-official-view] none of the ' + view.rows.length + ' rows has a growth: no print of a newest report fits'] : []);

function main([command, ...argv]) {
  const arg = (n) => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; }, universe = arg('--universe'), dir = arg('--data') || path.join(__dirname, '..', 'external-data'), today = arg('--today') || taipeiDate(new Date());
  if (command === 'write' && universe && /^\d{4}-\d\d-\d\d$/.test(arg('--as-of') || '') && arg('--out')) {
    const data = load(dir), tickers = boardListings(json(universe)), view = buildTaiwanView({ ...data, tickers, asOf: arg('--as-of'), generatedAt: new Date().toISOString() });
    const text = JSON.stringify(view) + '\n', errors = viewErrors(text, tickers, data, today);
    for (const e of errors) console.error('[tw-official-view] not written: ' + e);
    if (errors.length) return 1;
    writeFileAtomic(arg('--out'), text);
    for (const w of noGrowth(view)) console.log(w);
    if (!guardTerms().length) console.log(UNGUARDED);
    console.log(JSON.stringify(view.counts));
    return 0;
  }
  if (command !== 'check' || !universe || !arg('--file')) { console.error('usage: write --universe --as-of --out | check --universe --file'); return 2; }
  const errors = viewErrors(fs.readFileSync(arg('--file'), 'utf8'), boardListings(json(universe)), load(dir), today);
  for (const e of errors) console.error('[tw-official-view] ' + e);
  if (!errors.length) console.log('[tw-official-view] file is good');
  if (!guardTerms().length) console.log(UNGUARDED);
  return errors.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main, load, viewErrors, noGrowth, boardListings };
