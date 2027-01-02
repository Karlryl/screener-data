#!/usr/bin/env node
'use strict';
/**
 * scripts/write-fr-official-view.js: writes the shadow list of French annual figures from filings that already lie on disk (W17, France, prototype). No network.
 *
 *   node scripts/write-fr-official-view.js --in <folder> --out <file> --as-of <yyyy-mm-dd>
 *
 * <folder>/listings.json: [{"ticker": "OR.PA", "name": "...", "metadata": "MD….xml", "package": "FC….zip", "fileDate": "2026-04-02"}, or {"ticker", "name", "why": "<reason>"}].
 * When the metadata is that of another filing of the company, "file" gives the path of the package below the AMF folder, and the LEI must join the two.
 * Both files lie beside it, as published by DILA below https://echanges.dila.gouv.fr/OPENDATA/AMF/ . The list is not written when its own check finds anything.
 */
const fs = require('fs'), path = require('path');
const { buildView, viewErrors, readMetadata } = require('../lib/fr-official-view.js');

/**
 * Reads the folder. @param {string} folder See above. @returns {object[]} Listings for buildView.
 */
function readFolder(folder) {
  const at = (name) => { if (typeof name !== 'string' || name !== path.basename(name) || !/^[A-Za-z0-9_.-]+$/.test(name)) throw new Error('file name ' + JSON.stringify(name)); return path.join(folder, name); };
  return JSON.parse(fs.readFileSync(path.join(folder, 'listings.json'), 'utf8')).map((l) => {
    if (!l.package) return { ticker: l.ticker, name: l.name, filing: null, why: l.why };
    const metadata = readMetadata(fs.readFileSync(at(l.metadata), 'utf8'));
    if (path.posix.basename(l.file || metadata.file) !== l.package) throw new Error(l.ticker + ': the metadata names another file');
    return { ticker: l.ticker, name: l.name, filing: { ...(l.file ? { metadata: null, issuer: metadata, file: l.file } : { metadata }), bytes: fs.readFileSync(at(l.package)), fileDate: l.fileDate } };
  });
}

/** Command line. @param {string[]} argv Arguments. @returns {number} Exit code. */
function main(argv) {
  const arg = (k) => { const i = argv.indexOf('--' + k); return i < 0 ? null : argv[i + 1]; }, [input, out, asOf] = ['in', 'out', 'as-of'].map(arg);
  if (!input || !out || !/^\d{4}-\d\d-\d\d$/.test(asOf || '')) { console.error('usage: --in <folder> --out <file> --as-of <yyyy-mm-dd>'); return 2; }
  const view = buildView({ listings: readFolder(input), asOf, generatedAt: new Date().toISOString() }), errors = viewErrors(view);
  if (errors.length) { console.error('[fr] not written: ' + errors.join('; ')); return 1; }
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(view, null, 1) + '\n');
  console.log('[fr] ' + view.rows.length + ' rows, ' + view.without.length + ' without: ' + view.without.map((w) => w.ticker + ' ' + w.reason).join(', '));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main, readFolder };
