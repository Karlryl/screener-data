#!/usr/bin/env node
'use strict';
/**
 * scripts/write-br-official-view.js: writes and checks the list of Brazilian listings with official figures only (W17, Brazil). Offline, from the stored open data. Rules: docs/w17/brasilien-ansicht.md.
 *
 *   node scripts/write-br-official-view.js write --universe <filter/universum.json> --as-of <day> --out <file.json> [--data <external-data>]
 *   node scripts/write-br-official-view.js check --universe <filter/universum.json> --file <file.json> [--data <external-data>]
 */
const fs = require('node:fs'), path = require('node:path');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { guardTerms } = require('../lib/guard-terms.js');
const { buildBrazilView, SCHEMA } = require('../lib/br-official-view.js');

const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const load = (dir) => ({ store: json(path.join(dir, 'br-cvm', 'store.json')) });
/** Brazilian listings on the boards. @param {{rows: object[]}} universe filter/universum.json. @returns {string[]} Tickers. */
const boardListings = (universe) => universe.rows.filter((r) => r.b && /\.SA$/.test(r.t)).map((r) => r.t);

/** Reasons not to publish. @param {string} text The file. @param {string[]} tickers Board listings. @param {object} data The store, as { store }. @returns {string[]} Empty when it is good. */
function viewErrors(text, tickers, data) {
  let view;
  try { view = JSON.parse(text); } catch { return ['no JSON']; }
  if (view?.schema !== SCHEMA || !Array.isArray(view.rows)) return ['schema'];
  const out = [];
  if (JSON.stringify(buildBrazilView({ ...data, tickers, asOf: view.asOf, generatedAt: view.generatedAt })) !== JSON.stringify(view)) out.push('the list is not what the store gives');
  if (view.rows.length < 0.5 * tickers.length) out.push('only ' + view.rows.length + ' of ' + tickers.length + ' listings');
  if (guardTerms().some((t) => text.toLowerCase().includes(t))) out.push('a guarded term');
  return out;
}

function main([command, ...argv]) {
  const arg = (n) => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; }, universe = arg('--universe'), dir = arg('--data') || path.join(__dirname, '..', 'external-data');
  if (command === 'write' && universe && /^\d{4}-\d\d-\d\d$/.test(arg('--as-of') || '') && arg('--out')) {
    const view = buildBrazilView({ ...load(dir), tickers: boardListings(json(universe)), asOf: arg('--as-of'), generatedAt: new Date().toISOString() });
    writeFileAtomic(arg('--out'), JSON.stringify(view) + '\n');
    console.log(JSON.stringify(view.counts));
    return 0;
  }
  if (command !== 'check' || !universe || !arg('--file')) { console.error('usage: write --universe --as-of --out | check --universe --file'); return 2; }
  const errors = viewErrors(fs.readFileSync(arg('--file'), 'utf8'), boardListings(json(universe)), load(dir));
  for (const e of errors) console.error('[br-official-view] ' + e);
  if (!errors.length) console.log('[br-official-view] file is good');
  return errors.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main, viewErrors, boardListings };
