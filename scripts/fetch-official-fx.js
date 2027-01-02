#!/usr/bin/env node
'use strict';
/**
 * Fetch ECB reference rates and the Federal Reserve H.10 into external-data/official-fx.json
 * (W17 shadow data). Both sources must pass, else the store stays untouched and the exit code is 1.
 *
 * Usage: node scripts/fetch-official-fx.js [--out FILE] [--days 100]
 */
const fs = require('fs');
const path = require('path');
const fx = require('../lib/official-fx.js');
const { fetchBuffer } = require('../lib/fetch-retry.js');
const { writeJsonAtomic } = require('../lib/atomic-write.js');

const ECB_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml';
const H10_URL = 'https://www.federalreserve.gov/releases/h10/data/FRB_h10_xml.zip';
const HEADERS = { 'User-Agent': 'official-fx-reader/1.0' };   // no name or address (common rules)

/**
 * One run. Throws without writing when a source fails or a check does not pass.
 * @param {{out: string, days?: number, now?: Date, get?: Function}} opts - `get(url)` resolves to a Buffer.
 * @returns {Promise<{added: number, revised: number, newest: Object<string, string>}>}
 */
async function run(opts) {
  const now = opts.now || new Date();
  const today = now.toISOString().slice(0, 10);
  const since = new Date(now.getTime() - (opts.days || 100) * 86400000).toISOString().slice(0, 10);
  const get = opts.get || (async (url) => (await fetchBuffer(url, { headers: HEADERS, versuche: 3 })).body);
  // A store that cannot be read is a failure, never a reason to start a new one.
  const table = fs.existsSync(opts.out) ? JSON.parse(fs.readFileSync(opts.out, 'utf8')) : null;

  const fetched = {
    ecb: fx.parseEcbXml((await get(ECB_URL)).toString('utf8')),
    h10: fx.parseH10Xml(fx.h10XmlFromZip(await get(H10_URL)), { since }),
  };
  const problems = [];
  for (const source of ['ecb', 'h10']) {
    for (const p of fx.checkSource(source, fetched[source], table, today)) problems.push(`${source}: ${p}`);
  }
  if (problems.length) throw new Error('rejected, store untouched:\n  ' + problems.slice(0, 12).join('\n  '));

  const merged = fx.mergeStore(table, fetched, now.toISOString());
  if (merged.added || merged.revised) writeJsonAtomic(opts.out, merged.table, { indent: 1 });
  const newest = {};
  for (const s of ['ecb', 'h10']) newest[s] = Object.keys(merged.table.rates[s]).sort().pop();
  return { added: merged.added, revised: merged.revised, newest };
}

if (require.main === module) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : fallback;
  };
  run({
    out: path.resolve(arg('--out', path.join(__dirname, '..', 'external-data', 'official-fx.json'))),
    days: Number(arg('--days', '100')),
  }).then((r) => console.log(`[official-fx] added ${r.added}, revised ${r.revised}, newest ECB ${r.newest.ecb}, H.10 ${r.newest.h10}`))
    .catch((e) => { console.error('[official-fx] ' + e.message); process.exitCode = 1; });
}

module.exports = { run, ECB_URL, H10_URL };
