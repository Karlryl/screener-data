'use strict';
/**
 * scripts/write-sec-official-view.js: writes v1/sec/official-view.json, the list behind findash's view of firms with official figures only (W17 step 2d).
 *
 * write: from a checked folder v1/sec/quarters/ and SEC's names by CIK, which scripts/sec-latest-report.js keeps in its state (or a plain file, by hand). check: not 0 when the file must not be published, 3 when an error speaks against its content.
 * settle: behind the checks, in both jobs. A list whose content, or the content of its quarters, was refused is replaced by a withdrawal, so that findash empties its copy; one that is missing, too small or too old goes, and findash keeps the last good one. Rules: docs/w17/amtliche-ansicht.md.
 *
 *   node scripts/write-sec-official-view.js write --quarters <folder> (--state <state.json.gz> | --names <file.json, CIK -> name>) --out <file.json>
 *   node scripts/write-sec-official-view.js check --quarters <folder> --file <file.json>
 *   node scripts/write-sec-official-view.js settle --quarters <folder> --file <file.json> --as-of <day> [--refused <mark: the quarters were refused and are gone>] [--published <the file published before>]
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const { guardTerms } = require('../lib/guard-terms.js');
const { buildView, viewErrors, SCHEMA } = require('../lib/sec-official-view.js'), { speaksAgainst } = require('../lib/sec-quarter-series.js'), { checkFolder, safely } = require('./write-sec-quarter-series.js');

/** The day of a withdrawal, or null: these four fields and nothing else. */
function withdrawalDay(text) {
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  return Object.keys(v || {}).join() === 'schema,withdrawn,asOf,generatedAt' && v.schema === SCHEMA && v.withdrawn === true && isDay(v.asOf) && Number.isFinite(Date.parse(v.generatedAt)) ? v.asOf : null;
}

const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d), textOf = (file) => (file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
const readFolder = (dir) => new Map(fs.readdirSync(dir).map((n) => [n, fs.readFileSync(path.join(dir, n), 'utf8')]));

function main([command, ...argv]) {
  const opt = {}, names = { '--quarters': 'quarters', '--names': 'names', '--state': 'state', '--out': 'out', '--file': 'file', '--refused': 'refused', '--as-of': 'asOf', '--published': 'published' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (command === 'write' && opt.quarters && !opt.state !== !opt.names && opt.out) {
    const known = opt.names ? JSON.parse(fs.readFileSync(opt.names, 'utf8')) : JSON.parse(zlib.gunzipSync(fs.readFileSync(opt.state)).toString('utf8')).names || {};
    const view = buildView(readFolder(opt.quarters), known);
    writeFileAtomic(opt.out, JSON.stringify(view) + '\n');
    console.log(JSON.stringify(view.counts));
    return 0;
  }
  if (command === 'settle' && opt.quarters && opt.file && isDay(opt.asOf)) {
    if (withdrawalDay(textOf(opt.file)) === opt.asOf) { console.log('::warning::sec/official-view.json is withdrawn since sec-latest.'); return 0; }
    const folder = checkFolder(opt.quarters, opt.asOf), list = main(['check', '--quarters', opt.quarters, '--file', opt.file]);
    if (!folder.length && list === 0) return 0;
    const refused = list === 3 || speaksAgainst(folder) || (!!opt.refused && fs.existsSync(opt.refused));
    fs.rmSync(opt.file, { force: true });
    // A withdrawal stands until a good list replaces it: the deploy empties the folder, and without the file findash would go back to the list that was refused.
    const before = textOf(opt.published), stands = !refused && (withdrawalDay(before) || '9999') <= opt.asOf;
    // The time lets findash tell which of two files of one day is the later one.
    const text = refused ? JSON.stringify({ schema: SCHEMA, withdrawn: true, asOf: opt.asOf, generatedAt: new Date().toISOString() }) + '\n' : before;
    if (refused || stands) {
      fs.mkdirSync(path.dirname(opt.file), { recursive: true }); // gone where the whole job sec-latest failed: neither box nor quarters arrived
      writeFileAtomic(opt.file, text);
    }
    console.log('::warning::sec/official-view.json ' + (stands ? 'stays withdrawn, as published before' : refused ? 'did not pass its check and is withdrawn' : 'is missing, too small or too old and left out') + '; the daily boards are deployed anyway.');
    return 0;
  }
  if (command !== 'check' || !opt.quarters || !opt.file) { console.error('usage: write --quarters --state|--names --out | check --quarters --file | settle --quarters --file --as-of [--refused] [--published]'); return 2; }
  if (!fs.existsSync(opt.file) || !fs.existsSync(path.join(opt.quarters, 'index.json'))) { console.error('[sec-official-view] no view, or no quarters beside it'); return 1; }
  const text = fs.readFileSync(opt.file, 'utf8'), errors = safely(() => viewErrors(text, readFolder(opt.quarters)));
  if (guardTerms().some((t) => text.toLowerCase().includes(t))) errors.push('a guarded term'); // the guard over the whole export would stop the boards
  for (const e of errors.slice(0, 20)) console.error('[sec-official-view] ' + e);
  if (!errors.length) console.log('[sec-official-view] file is good');
  return speaksAgainst(errors) ? 3 : errors.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main };
