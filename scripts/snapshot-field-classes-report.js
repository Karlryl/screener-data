#!/usr/bin/env node
'use strict';
// W17 step s0a: compares real snapshots with the class list and prints the number of paths per class.
// node scripts/snapshot-field-classes-report.js --snapshots=<dir> [--fixture=<file>] [--write-fixture --day=YYYY-MM-DD] [--json]
// Exit 1 when a snapshot holds a path the list does not know. A path that is only missing on this day is printed, not an error.
// Reads one snapshot at a time; writes nothing but the inventory, and that only with --write-fixture.
const fs = require('fs');
const path = require('path');
const { isMetadataSnapshot } = require('../lib/snapshot-fs.js');
const { CLASSES, normalizePath, eachLeaf, fieldClasses } = require('../lib/snapshot-field-classes.js');

const FIXTURE = path.join(__dirname, '..', 'tests', 'fixtures', 'snapshot-field-paths.json');

/**
 * Collects the collapsed leaf paths of a snapshot folder with the number of snapshots that hold each.
 * @param {string} dir Snapshot folder.
 * @param {object[]} mapKeys Named map rules of the list.
 * @returns {{snapshots: number, paths: Object<string, number>}} Inventory, sorted by path.
 */
function inventory(dir, mapKeys) {
  const count = new Map(), known = new Map();
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json') && !isMetadataSnapshot(f)).sort();
  if (!files.length) throw new Error(`no snapshots in ${dir}`);
  for (const file of files) {
    let snapshot;
    try { snapshot = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')); } catch (e) { throw new Error(`${file} is not readable: ${e.message}`); }
    const seen = new Set();
    eachLeaf(snapshot, raw => {
      let key = known.get(raw);
      if (key === undefined) known.set(raw, key = normalizePath(raw, mapKeys));
      seen.add(key);
    });
    for (const key of seen) count.set(key, (count.get(key) || 0) + 1);
  }
  return { snapshots: files.length, paths: Object.fromEntries([...count].sort((a, b) => (a[0] < b[0] ? -1 : 1))) };
}

/**
 * Compares an inventory with the class list.
 * @param {Object<string, number>} paths Collapsed path to number of snapshots.
 * @param {object[]} entries Entries of the list.
 * @returns {{perClass: object, unknown: string[], unseen: string[], wrongMark: string[]}} `unseen` are entries no snapshot
 *   holds; `wrongMark` are entries whose `notInSnapshots` mark does not fit the inventory.
 */
function compare(paths, entries) {
  const byPath = new Map(entries.map(e => [e.path, e])), has = p => Object.hasOwn(paths, p);
  const perClass = Object.fromEntries(CLASSES.map(c => [c, { paths: 0, notInSnapshots: 0, removedAtCut: 0 }]));
  for (const e of entries) {
    const n = perClass[e.class];
    n.paths++; n.notInSnapshots += has(e.path) ? 0 : 1; n.removedAtCut += e.removedAtCut ? 1 : 0;
  }
  return { perClass, unknown: Object.keys(paths).filter(p => !byPath.has(p)), unseen: entries.filter(e => !has(e.path)).map(e => e.path),
    wrongMark: entries.filter(e => has(e.path) === !!e.notInSnapshots).map(e => e.path) };
}

function main() {
  const opt = Object.fromEntries(process.argv.slice(2).map(a => { const m = /^--([\w-]+)(?:=(.*))?$/.exec(a); if (!m) throw new Error('unknown argument ' + a); return [m[1], m[2] ?? true]; }));
  const { list } = fieldClasses(), file = opt.fixture || FIXTURE;
  if (typeof opt.snapshots !== 'string') throw new Error('--snapshots=<dir> is missing');
  const live = inventory(opt.snapshots, list.mapKeys), r = compare(live.paths, list.entries);
  if (opt['write-fixture']) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(opt.day || '')) throw new Error('--write-fixture needs --day=YYYY-MM-DD');
    const rows = Object.entries(live.paths).map(([p, n]) => `  ${JSON.stringify(p)}: ${n}`).join(',\n');
    fs.writeFileSync(file, `{\n "about": "Collapsed leaf paths of all snapshots of one day and the number of snapshots that hold each. Names and counts only. Written by scripts/snapshot-field-classes-report.js --write-fixture.",\n "day": "${opt.day}",\n "snapshots": ${live.snapshots},\n "paths": {\n${rows}\n }\n}\n`);
  }
  const old = JSON.parse(fs.readFileSync(file, 'utf8'));
  const report = { snapshots: live.snapshots, paths: Object.keys(live.paths).length, entries: list.entries.length, ...r,
    newSinceInventory: Object.keys(live.paths).filter(p => !Object.hasOwn(old.paths, p)), goneSinceInventory: Object.keys(old.paths).filter(p => !Object.hasOwn(live.paths, p)) };
  if (opt.json) console.log(JSON.stringify(report, null, 1));
  else {
    console.log(`${report.snapshots} snapshots, ${report.paths} paths; list: ${report.entries} entries`);
    for (const c of CLASSES) console.log(`${c}: ${r.perClass[c].paths} paths, ${r.perClass[c].notInSnapshots} of them in no snapshot, ${r.perClass[c].removedAtCut} dropped at the cut`);
    for (const [k, v] of [['paths without a class', r.unknown], ['entries whose mark notInSnapshots does not fit', r.wrongMark], [`new against the inventory of ${old.day}`, report.newSinceInventory], [`gone against the inventory of ${old.day}`, report.goneSinceInventory]]) console.log(`${k}: ${v.length}${v.length ? ' ' + v.slice(0, 20).join(', ') : ''}`);
  }
  // A rare path may be missing on another day; only a path without a class is an error there.
  if (r.unknown.length) { console.error('::error::[snapshot-field-classes] snapshot paths without a class: ' + r.unknown.join(', ')); process.exitCode = 1; }
}

module.exports = { FIXTURE, inventory, compare };
if (require.main === module) main();
