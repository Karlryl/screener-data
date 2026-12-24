#!/usr/bin/env node
'use strict';
/**
 * Guard for the discovery sources of refresh-universe.js (23.12.2026, when the list of the Indian exchange went out).
 *
 * main() matches the results of Promise.allSettled([...]) to DISCOVERY_SOURCE_NAMES by position. Removing or adding only
 * the name or only the call would label every later source wrongly (yield line, degraded sources) without any error.
 * The table below says which call belongs to which name; the file is read as text because main() needs the network.
 *
 * Run: node tests/discovery-quellen-reihenfolge.test.js   (exit 0/1)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'refresh-universe.js'), 'utf8');

const EXPECTED = [
  ['nasdaq-all', 'fetchNasdaqAll'], ['sec-tickers', 'fetchSecTickers'], ['finnhub', 'fetchFinnhubUniverse'],
  ['wikipedia-indices', 'fetchWikipediaIndices'], ['otc-markets', 'fetchOTCMarkets'], ['nasdaq-api', 'fetchNasdaqApiList'],
  ['edinet-jp', 'fetchEdinetJapan'], ['finmind-tw', 'fetchTaiwanUniverse'], ['opendart-kr', 'fetchOpenDartKr'],
  ['sse-cn', 'fetchSseUniverse'], ['szse-cn', 'fetchSzseUniverse'], ['hkex-hk', 'fetchHkexUniverse'],
  ['xetra', 'fetchXetraUniverse'], ['nordic', 'fetchNordicUniverse'], ['oslo', 'fetchOsloUniverse'],
  ['lse-uk', 'fetchLseUniverse'], ['tsx-ca', 'fetchTsxCanada'], ['asx-au', 'fetchAsxUniverse'],
  ['tv-scanner', 'discoverTvScanner'],
];

/** Names and calls of the two lists in the source text, comments removed. */
function sources(src) {
  const plain = src.replace(/^\s*\/\/[^\n]*\n/gm, '').replace(/\/\/[^\n'"`]*$/gm, '');
  const names = /const DISCOVERY_SOURCE_NAMES = \[([\s\S]*?)\];/.exec(plain);
  const calls = /const discoverySources = await Promise\.allSettled\(\[([\s\S]*?)\]\);/.exec(plain);
  assert.ok(names && calls, 'both lists are found in refresh-universe.js');
  return {
    names: [...names[1].matchAll(/'([^']+)'/g)].map(m => m[1]),
    calls: calls[1].split(',').map(x => x.trim()).filter(Boolean).map(x => x.replace(/\(\)$/, '')),
  };
}

/** Everything wrong with the pairing; empty when names and calls belong together. */
function problems(src) {
  const { names, calls } = sources(src), out = [];
  if (names.length !== calls.length) out.push(`${names.length} names, ${calls.length} calls`);
  for (let i = 0; i < Math.max(names.length, calls.length, EXPECTED.length); i++) {
    const [name, call] = EXPECTED[i] || [];
    if (names[i] !== name || calls[i] !== call) { out.push(`position ${i}: ${names[i]} / ${calls[i]}, expected ${name} / ${call}`); break; }
  }
  return out;
}

assert.deepEqual(problems(SRC), [], 'every discovery name stands at the position of its own call');
for (const [, call] of EXPECTED) {
  assert.match(SRC, new RegExp('const \\{[^}]*\\b' + call + '\\b[^}]*\\}\\s*= require\\(\'\\./discovery/'), call + ' is imported from discovery/');
}

// Break once, on a copy of the text: only the name gone, only the call gone, two calls swapped.
const broken = (from, to) => { assert.equal(SRC.split(from).length, 2, 'anchor found once: ' + from); return SRC.replace(from, to); };
assert.match(problems(broken("'oslo', 'lse-uk',", "'oslo',")).join(), /18 names, 19 calls/);
assert.match(problems(broken('    fetchOsloUniverse(),\n', '')).join(), /19 names, 18 calls/);
assert.match(problems(broken('    fetchLseUniverse(),\n    fetchTsxCanada(),\n', '    fetchTsxCanada(),\n    fetchLseUniverse(),\n')).join(), /position 15: lse-uk \/ fetchTsxCanada/);

// India stays discoverable: Yahoo's exchange screener asks both Indian exchanges.
const { EXCHANGE_CODES } = require('../refresh-universe.js');
assert.ok(EXCHANGE_CODES.includes('NSI') && EXCHANGE_CODES.includes('BSE'), 'both Indian exchanges stay in the Yahoo screener');

console.log(`discovery-quellen-reihenfolge: ${EXPECTED.length} sources, names and calls aligned, 3 deliberate breaks caught`);
