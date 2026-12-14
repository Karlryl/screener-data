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

// A shard (or the merge) that restored no store must fail, not pull cold / merge fresh files over the stored rows.
// A failed pull leg skips the merge job (needs: pull, no `if:`), so nothing is overwritten.
function pruefeGuard(sp) {
  for (const [job, nextStep] of [['pull', 'Run Yahoo Pull'], ['merge', 'Download all shard snapshots']]) {
    const s = sp.indexOf('\n  ' + job + ':\n');
    assert.ok(s >= 0, 'job ' + job + ' not found');
    const sect = sp.slice(s, job === 'pull' ? sp.indexOf('\n  merge:\n') : sp.length);
    const g = schritt(sect, 'Require a restored store');
    assert.ok(g, job + ': guard step "Require a restored store" missing');
    assert.match(g, /steps\.restore_store\.outputs\.cache-matched-key == ''/, job + ': guard does not test cache-matched-key');
    assert.match(g, /exit 1/, job + ': guard does not fail the job');
    assert.match(g, /ALLOW_COLD_STORE: \$\{\{ inputs\.allow_cold_store \}\}/, job + ': guard bypass is not fed by the allow_cold_store input');
    assert.match(g, /if \[ "\$ALLOW_COLD_STORE" = "true" \] && \[ -z "\$STORE_RESTORE_KEY" \]; then[\s\S]*?::warning::[\s\S]*?exit 0/, job + ': bypass must be explicit allow_cold_store=true, no repair key, and only warn');
    assert.ok(sect.indexOf('id: restore_store') < sect.indexOf(g) && sect.indexOf(g) < sect.indexOf(nextStep), job + ': guard must sit between the restore and the pull/merge work');
  }
  // The bypass is tied to that dispatch input ONLY: boolean, default false, and no other place reads it.
  const inp = sp.match(/^ {6}allow_cold_store:\n((?: {8}.+\n)+)/m);
  assert.ok(inp, 'workflow_dispatch input allow_cold_store missing');
  assert.match(inp[1], /default: false\b/, 'allow_cold_store must default to false');
  assert.match(inp[1], /type: boolean/, 'allow_cold_store must be boolean');
  const nutzungen = sp.split(/\r?\n/).filter((l) => /allow_cold_store/.test(l) && !/^\s*#/.test(l) && !/^ {6}allow_cold_store:$/.test(l) && !/^ {8}(description|required|default|type):/.test(l));
  assert.equal(nutzungen.length, 2, 'allow_cold_store must only feed the two guard env lines (shard + merge): ' + nutzungen.join(' | '));
  assert.ok(nutzungen.every((l) => /^\s+ALLOW_COLD_STORE: \$\{\{ inputs\.allow_cold_store \}\}$/.test(l)), 'unexpected use of allow_cold_store: ' + nutzungen.join(' | '));
  assert.match(schritt(sp, 'Run Yahoo Pull'), /FUNDAMENTALS_MAX_AGE_DAYS: '0'/, "shards must keep the daily full pull (MAX_AGE '7' would defer fundamentals to the 30-day refresh)");
}
test('shard and merge fail when no store was restored; shards keep the daily full pull', () => pruefeGuard(SP));
test('counter-check: removing the guard turns red', () => {
  const ohne = SP.replace(/- name: Require a restored store/g, '- name: Other step');
  assert.notEqual(ohne, SP, 'mutation changed nothing');
  assert.throws(() => pruefeGuard(ohne), /guard step/);
  const schwach = SP.replace(/cache-matched-key == ''/g, "cache-matched-key == 'x'");
  assert.notEqual(schwach, SP, 'mutation changed nothing');
  assert.throws(() => pruefeGuard(schwach), /cache-matched-key/);
  const bypass = SP.replace(/"\$ALLOW_COLD_STORE" = "true"/g, '"$ALLOW_COLD_STORE" = "false"');
  assert.notEqual(bypass, SP, 'mutation changed nothing');
  assert.throws(() => pruefeGuard(bypass), /bypass must be explicit/);
  const fremd = SP.replace(/(steps\.restore_store\.outputs\.cache-matched-key == '') \|\|/, "$1 && inputs.allow_cold_store != true ||");
  assert.notEqual(fremd, SP, 'mutation changed nothing');
  assert.throws(() => pruefeGuard(fremd), /only feed the two guard env lines/);
  const woechentlich =SP.replace("FUNDAMENTALS_MAX_AGE_DAYS: '0'", "FUNDAMENTALS_MAX_AGE_DAYS: '7'");
  assert.notEqual(woechentlich, SP, 'mutation changed nothing');
  assert.throws(() => pruefeGuard(woechentlich), /daily full pull/);
});

// 13.12.2026 (Codex review of #194, P3): when "Require a restored store" fails in a shard (e.g. a prefix-only hit
// for the repair key), the baseline copy is skipped; isolate and upload ran anyway under always() and shipped the
// unchanged restored store as "fresh" output. They must run only after a successful baseline copy.
// The check SIMULATES the pull job's step conditions (GitHub Actions rules: a step without "if:" runs on success();
// a failed step with continue-on-error does not fail the job), instead of only matching text.
function pullSteps(sp) {
  const s = sp.indexOf('\n  pull:\n');
  assert.ok(s >= 0, 'job pull not found');
  const sect = sp.slice(s, sp.indexOf('\n  merge:\n'));
  const lines = sect.split(/\r?\n/);
  const starts = lines.map((l, i) => (/^ {6}- (name|uses): /.test(l) ? i : -1)).filter((i) => i >= 0);
  return starts.map((st, k) => {
    const block = lines.slice(st, k + 1 < starts.length ? starts[k + 1] : lines.length).join('\n');
    return {
      name: (block.match(/- name: (.+)/) || [])[1] || '?',
      id: feld(block, 'id'),
      cond: feld(block, 'if'),
      coe: feld(block, 'continue-on-error') === 'true',
    };
  });
}
// forced: { '<step name part>': 'failure' } -> outcome of every step ('success' | 'failure' | 'skipped')
function simuliere(steps, forced) {
  let jobFailed = false;
  const outcome = {};
  const res = [];
  for (const st of steps) {
    // GitHub adds an implicit success() when a condition names no status function
    const c = !st.cond ? 'success()' : (/\b(always|success|failure|cancelled)\(\)/.test(st.cond) ? st.cond : 'success() && (' + st.cond + ')');
    if (!/^[\w\s.()'=!&|-]+$/.test(c)) throw new Error('condition not simulable: ' + c);
    const js = c
      .replace(/\balways\(\)/g, 'true')
      .replace(/\bsuccess\(\)/g, String(!jobFailed))
      .replace(/\bfailure\(\)/g, String(jobFailed))
      .replace(/steps\.(\w+)\.outcome\s*==\s*'(\w+)'/g, (m, id, v) => JSON.stringify(outcome[id] === v))
      .replace(/steps\.restore_store\.outputs\.[\w-]+/g, "''")
      .replace(/inputs\.\w+/g, "''")
      .replace(/==/g, '===').replace(/!===/g, '!==');
    let runs;
    // the guard's own condition reads cache outputs; the scenario decides whether it ran and how
    const key = Object.keys(forced).find((k) => st.name.includes(k));
    if (key) runs = true; else runs = Function('return (' + js + ');')();
    const o = !runs ? 'skipped' : (key ? forced[key] : 'success');
    if (st.id) outcome[st.id] = o;
    if (o === 'failure' && !st.coe) jobFailed = true;
    res.push({ name: st.name, outcome: o });
  }
  return res;
}
function pruefeUploadNachBaseline(sp) {
  const steps = pullSteps(sp);
  const copy = steps.find((s) => s.name.includes('Copy restored store to baseline dir'));
  assert.ok(copy, 'pull: baseline copy step missing');
  assert.equal(copy.id, 'baseline_copy', 'pull: baseline copy step needs id baseline_copy');
  const get = (res, n) => (res.find((r) => r.name.includes(n)) || {}).outcome;
  // red store check: nothing may be isolated or uploaded
  const rot = simuliere(steps, { 'Require a restored store': 'failure' });
  assert.equal(get(rot, 'Copy restored store'), 'skipped', 'baseline copy must not run after a red store check');
  assert.equal(get(rot, 'Isolate fresh shard output'), 'skipped', 'isolate runs after a red store check');
  assert.equal(get(rot, 'Upload shard snapshots'), 'skipped', 'upload runs after a red store check (would ship the restored store as fresh)');
  // store check passes, the Yahoo pull fails (continue-on-error): what was fetched is still handed over
  const pullRot = simuliere(steps, { 'Run Yahoo Pull': 'failure' });
  assert.equal(get(pullRot, 'Isolate fresh shard output'), 'success', 'isolate must still run when only the pull leg failed');
  assert.equal(get(pullRot, 'Upload shard snapshots'), 'success', 'upload must still run when only the pull leg failed');
  // normal run
  const gruen = simuliere(steps, {});
  assert.equal(get(gruen, 'Upload shard snapshots'), 'success', 'upload must run in a normal run');
}
test('shard: isolate and upload run only after a successful baseline copy (red store check stops the upload)', () => pruefeUploadNachBaseline(SP));
test('counter-check: upload under plain always() turns red', () => {
  const kaputt = SP.replace(/(- name: Upload shard snapshots\n\s+if: )always\(\) && steps\.baseline_copy\.outcome == 'success'/, '$1always()');
  assert.notEqual(kaputt, SP, 'mutation changed nothing');
  assert.throws(() => pruefeUploadNachBaseline(kaputt), /upload runs after a red store check/);
  const isoKaputt = SP.replace(/(- name: Isolate fresh shard output\n\s+if: )always\(\) && steps\.baseline_copy\.outcome == 'success'/, '$1always()');
  assert.notEqual(isoKaputt, SP, 'mutation changed nothing');
  assert.throws(() => pruefeUploadNachBaseline(isoKaputt), /isolate runs after a red store check/);
  const nieHoch = SP.replace(/(- name: Upload shard snapshots\n\s+if: always\(\) && steps\.baseline_copy\.outcome == )'success'/, "$1'failure'");
  assert.notEqual(nieHoch, SP, 'mutation changed nothing');
  assert.throws(() => pruefeUploadNachBaseline(nieHoch), /upload must still run when only the pull leg failed/);
});

console.log(`\nsmallcap-store-artifact-wiring.test.js: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
