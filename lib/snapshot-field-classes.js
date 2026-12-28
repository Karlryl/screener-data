'use strict';
// W17 step s0a: every field path of a snapshot carries exactly one class (plan 4.1, 4.8). The list itself is
// configs/snapshot-field-classes.json. An unknown path throws: a new field needs a decision before anything reads it.
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'configs', 'snapshot-field-classes.json');
const CLASSES = Object.freeze(['company', 'market', 'estimate', 'technical']);
// Names that say nothing on their own: the nearest speaking name above them has to appear in the writer and readers.
const PLAIN = new Set(['value', 'source', 'asOf', 'confidence', 'end', 'field', 'reason', 'index', 'currency', 'unit', 'basis',
  'duration', 'fetchedAt', 'from', 'to', 'page', 'quote', 'url', 'date', 'type', 'owner', 'note', 'title', 'form', 'start', 'filed',
  'tag', 'period', 'revision', 'factor', 'class', 'close', 'shares', 'ticker', 'missing', 'name', 'growth', 'avg', 'quarter']);

/**
 * Turns a concrete path into the form of the list: array positions become [], named maps get their placeholder.
 * @param {string} raw Path such as `annual.annualRev[0].value`.
 * @param {object[]} mapKeys Named map rules of the list (`match`, `to`).
 * @returns {string} Collapsed path.
 */
function normalizePath(raw, mapKeys) {
  let p = String(raw).replace(/\[\d+\]/g, '[]');
  for (const rule of mapKeys) {
    const re = new RegExp(rule.match);
    for (let before = null; rule.repeat && before !== p;) { before = p; p = p.replace(re, rule.to); }
    if (!rule.repeat) p = p.replace(re, rule.to);
  }
  return p;
}

/**
 * Collects the leaf paths of one snapshot. A null or empty container is a leaf of its own.
 * @param {*} node Snapshot or part of it.
 * @param {function(string, *): void} visit Receives the raw path (array positions as []) and the leaf value.
 * @param {string} [at] Path of the node.
 * @returns {void}
 */
function eachLeaf(node, visit, at = '') {
  if (Array.isArray(node)) {
    if (!node.length) visit(at + '[]', node);
    for (const x of node) eachLeaf(x, visit, at + '[]');
  } else if (node !== null && typeof node === 'object' && Object.keys(node).length) {
    for (const k of Object.keys(node)) eachLeaf(node[k], visit, at ? at + '.' + k : k);
  } else visit(at, node);
}

/**
 * The word a writer or reader of an entry has to contain: the last name of the path that speaks for itself.
 * @param {{path: string, anchor?: string}} entry Entry of the list.
 * @returns {string} Name to look for in the source file.
 */
function anchorOf(entry) {
  if (entry.anchor) return entry.anchor;
  const names = entry.path.split('.').map(s => s.replace(/\[\]/g, '')).filter(s => s && !s.startsWith('{'));
  return [...names].reverse().find(s => !PLAIN.has(s)) || names[0];
}

/**
 * Lists every formal fault of the class list; an empty array means the list is usable.
 * @param {string} text Raw JSON text (a path or class named twice is only visible there).
 * @returns {string[]} Faults in plain words.
 */
function listFaults(text) {
  const list = JSON.parse(text), faults = [], seen = new Map();
  for (const line of text.split('\n')) {
    const n = (line.match(/"class":/g) || []).length;
    if (/^\s*\{"path":/.test(line) && n !== 1) faults.push(`entry with ${n} classes: ${line.trim().slice(0, 90)}`);
  }
  if ((text.match(/"path":/g) || []).length !== list.entries.length) faults.push('every entry needs its own line that starts with "path"');
  for (const e of list.entries) {
    if (seen.has(e.path)) faults.push(`path listed twice: ${e.path} (${seen.get(e.path)}, ${e.class})`);
    seen.set(e.path, e.class);
    if (!CLASSES.includes(e.class)) faults.push(`unknown class ${e.class}: ${e.path}`);
    if (normalizePath(e.path, list.mapKeys) !== e.path) faults.push(`path is not in collapsed form: ${e.path}`);
    if (!e.meaning) faults.push(`meaning missing: ${e.path}`);
    if (!Array.isArray(e.writer) || !Array.isArray(e.readers) || !e.writer.length) faults.push(`writer or readers missing: ${e.path}`);
    if (e.class !== 'technical' && !e.official) faults.push(`official source missing (or "none yet"): ${e.path}`);
  }
  return faults;
}

let cache = null;
/**
 * Loads the list once and refuses a faulty one.
 * @returns {{list: object, byPath: Map<string, object>}} The list and its entries by path.
 */
function fieldClasses() {
  if (cache) return cache;
  const text = fs.readFileSync(FILE, 'utf8'), faults = listFaults(text);
  if (faults.length) throw new Error(`[snapshot-field-classes] ${faults.length} faults: ${faults.slice(0, 5).join('; ')}`);
  const list = JSON.parse(text);
  return (cache = { list, byPath: new Map(list.entries.map(e => [e.path, e])) });
}

/**
 * Class entry of a snapshot path.
 * @param {string} p Path with or without array positions, for example `annual.annualRev[0].value`.
 * @returns {object} The entry (`path`, `class`, `meaning`, `writer`, `readers`, `official`, `removedAtCut`).
 * @throws {Error} When the list does not know the path.
 */
function fieldClassOf(p) {
  const { list, byPath } = fieldClasses(), key = normalizePath(p, list.mapKeys), entry = byPath.get(key);
  if (!entry) throw new Error(`[snapshot-field-classes] no class for snapshot path "${key}"; add it to configs/snapshot-field-classes.json`);
  return entry;
}

/**
 * Every side store with its class. A store the list may not name comes last, with `file: null` and the place of its row, so
 * that a caller who goes through the stores cannot take the list for complete.
 * @returns {object[]} Entries (`file`, `class`, `content`, `origin`, `writer`, `readers`); for the unnamed one `file: null`, `class`, `where`, `why`.
 */
function sideStoreList() {
  const { list } = fieldClasses(), { stores, ...rest } = list.keptOutside;
  return [...list.sideStores, ...Array.from({ length: stores }, () => ({ file: null, ...rest }))];
}

module.exports = { CLASSES, FILE, normalizePath, eachLeaf, anchorOf, listFaults, fieldClasses, fieldClassOf, sideStoreList };
