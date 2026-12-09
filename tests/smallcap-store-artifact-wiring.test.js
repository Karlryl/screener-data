'use strict';
/** tests/smallcap-store-artifact-wiring.test.js — Standalone-Runner.
 *
 * DIE ZUSICHERUNG (T135 Option B, 21.09.2026): das Artefakt `smallcap-store-merged` aus
 * smallcap-pull.yml ist DIESELBE Population, die der Scoring-Job von daily-pull.yml liest.
 * Drei Stellen muessen zusammenpassen: der Cache-Save (Pfad + Key), der Artefakt-Upload (Pfad)
 * und der Restore im Tageslauf (Pfad + restore-keys-Praefix). Wandert eine davon, misst die
 * Paritaetsluecke still eine andere Population als das Board.
 * Liest die Dateien als TEXT (wie rule40-ci-wiring.test.js); geprueft werden genau diese Schritte.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..');
const wf = (n) => fs.readFileSync(path.join(REPO, '.github', 'workflows', n), 'utf8');

// Schritt-Block ab "- name: <titel>" bis zum naechsten "- name:" gleicher Einrueckung oder Dateiende.
function schritt(text, titel) {
  const lines = text.split(/\r?\n/);
  const i = lines.findIndex((l) => /^\s*- name: /.test(l) && l.includes(titel));
  if (i < 0) return null;
  const indent = lines[i].indexOf('- name:');
  let j = i + 1;
  while (j < lines.length && !(lines[j].indexOf('- name:') === indent && /^\s*- name: /.test(lines[j]))) j++;
  return lines.slice(i, j).join('\n');
}
const feld = (block, key) => { const m = block && block.match(new RegExp('^[ ]+' + key + ':[ ]*(.+?)[ ]*$', 'm')); return m ? m[1] : null; };

let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.error('FAIL   ' + name + '\n       ' + e.message); }
}

function pruefe(sp, daily) {
  const save = schritt(sp, 'Save merged small-cap store');
  const up = schritt(sp, 'Upload merged small-cap store');
  const restore = schritt(daily, 'Restore Small-Cap Store');
  assert.ok(save, 'Cache-Save-Schritt fehlt in smallcap-pull.yml');
  assert.ok(up, 'Artefakt-Upload-Schritt fehlt in smallcap-pull.yml');
  assert.ok(restore, 'Restore-Schritt fehlt in daily-pull.yml');
  assert.equal(feld(up, 'name'), 'smallcap-store-merged', 'Artefakt-Name weicht ab');
  assert.equal(feld(up, 'retention-days'), '3', 'Aufbewahrung weicht ab');
  assert.equal(feld(up, 'path'), feld(save, 'path'), 'Upload-Pfad ist nicht der gespeicherte Store');
  assert.equal(feld(up, 'path'), feld(restore, 'path'), 'Upload-Pfad ist nicht, was das Scoring liest');
  const prefix = (restore.match(/restore-keys:\s*\|\s*\n\s*(\S+)/) || [])[1];
  assert.ok(prefix, 'restore-keys-Praefix nicht gefunden');
  assert.ok(feld(save, 'key').startsWith(prefix), `Save-Key ${feld(save, 'key')} passt nicht zum Restore-Praefix ${prefix}`);
  // Reihenfolge: der Upload kommt NACH dem Save (derselbe gemergte Stand).
  assert.ok(sp.indexOf(up) > sp.indexOf(save), 'Upload steht vor dem Save');
}

const SP = wf('smallcap-pull.yml'), DAILY = wf('daily-pull.yml');
test('Artefakt = gespeicherter Store = gelesener Store (Pfad, Key-Praefix, Name, Aufbewahrung)', () => pruefe(SP, DAILY));
test('Gegenprobe: verschobener Upload-Pfad wird rot', () => {
  const kaputt = SP.replace(/(name: smallcap-store-merged\n\s+path: )snapshots-smallcap/, '$1snapshots');
  assert.notEqual(kaputt, SP, 'Mutation hat nichts veraendert');
  assert.throws(() => pruefe(kaputt, DAILY), /Upload-Pfad/);
});
test('Gegenprobe: anderer Restore-Praefix im Tageslauf wird rot', () => {
  const kaputt = DAILY.replace(/restore-keys: \|\n(\s+)snapshots-smallcap-store-/, 'restore-keys: |\n$1andere-population-');
  assert.notEqual(kaputt, DAILY, 'Mutation hat nichts veraendert');
  assert.throws(() => pruefe(SP, kaputt), /Restore-Praefix/);
});

// 09.12.2026 (small-cap overview 180 -> 13 rows): GitHub ties a cache entry to its PATH (cache version), not
// only to its key. The four pull shards restored 'snapshots-smallcap-store-*' with path snapshots-smallcap-baseline
// while merge saved and restored it with path snapshots-smallcap, so the shards never found the store ("Cache not
// found" every run) and the revenue guard had nothing to keep. EVERY restore/save step on that key family, in any
// workflow, must use one and the same path.
const STORE_KEY = 'snapshots-smallcap-store-';
function storeSteps(files) {
  const out = [];
  for (const [file, text] of Object.entries(files)) {
    const lines = text.split(/\r?\n/);
    const starts = lines.map((l, i) => (/^\s*- (name|uses): /.test(l) ? i : -1)).filter((i) => i >= 0);
    starts.forEach((s, k) => {
      const block = lines.slice(s, k + 1 < starts.length ? starts[k + 1] : lines.length).join('\n');
      if (/uses:\s*actions\/cache(\/restore|\/save)?@/.test(block) && block.includes(STORE_KEY)) {
        out.push({ file, name: (block.match(/- name: (.+)/) || [])[1] || '?', path: feld(block, 'path') });
      }
    });
  }
  return out;
}
function pruefePfad(files) {
  const steps = storeSteps(files);
  assert.ok(steps.length >= 5, 'expected >= 5 store cache steps (shard restore, merge restore + save, daily restore, monthly restore), found ' + steps.length);
  const pfade = new Set(steps.map((s) => s.path));
  assert.equal(pfade.size, 1, 'cache path differs between store steps (cache version = path): ' + steps.map((s) => s.file + ' [' + s.name + '] path=' + s.path).join(' | '));
}
const ALLE = Object.fromEntries(fs.readdirSync(path.join(REPO, '.github', 'workflows')).filter((n) => /\.ya?ml$/.test(n)).map((n) => [n, wf(n)]));
test('every restore/save step on snapshots-smallcap-store-* uses the same cache path', () => pruefePfad(ALLE));
test('counter-check: a shard restore with another path turns red', () => {
  const kaputt = { ...ALLE, 'smallcap-pull.yml': ALLE['smallcap-pull.yml'].replace(/(name: Restore merged small-cap store \(diet baseline\)[\s\S]*?path: )snapshots-smallcap\b/, '$1snapshots-smallcap-baseline') };
  assert.notEqual(kaputt['smallcap-pull.yml'], ALLE['smallcap-pull.yml'], 'mutation changed nothing');
  assert.throws(() => pruefePfad(kaputt), /cache path differs/);
});

console.log(`\nsmallcap-store-artifact-wiring.test.js: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
