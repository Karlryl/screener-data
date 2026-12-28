'use strict';
/**
 * Runs the lines of daily-pull.yml that fetch and unpack the official store (W17 switch), as they stand there, against a folder in place of the
 * release. Used by tests/official-only.test.js; the test of the daily store can hand it a package of the real packing program.
 */
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawnSync } = require('node:child_process');
const ROOT = path.join(__dirname, '..'), slash = (p) => p.replace(/\\/g, '/');

/**
 * @param {string} folder Holds what the release would hold: the pointer and the dated archive.
 * @param {string} [base] Where the temporary folder goes.
 * @returns {{status: number, said: string, store: string, asOf: string|null}} Exit code, output, the folder it was unpacked to and the day it named.
 */
function openStore(folder, base = os.tmpdir()) {
  const step = fs.readFileSync(path.join(ROOT, '.github/workflows/daily-pull.yml'), 'utf8').replace(/\r\n/g, '\n').split(/\n(?= {6}- )/).find((s) => /name: Official figures only \(/.test(s));
  const lines = step.slice(step.indexOf('        run: |\n') + 15).split('\n'), last = lines.findIndex((l) => /official-snapshot-shadow\.js/.test(l));
  if (last < 5) throw new Error('daily-pull.yml: the lines before official-snapshot-shadow.js were not found');
  const work = fs.mkdtempSync(path.join(base, 'official-store-step-')), script = path.join(work, 'step.sh');
  // Like the real command it takes what the pattern names and fails when nothing is there.
  const gh = 'gh() { [ "$1 $2 $3 $4 $6" = "release download official-store --pattern --dir" ] && cp "$PACKAGE/$5" "$7/"; }\n';
  fs.writeFileSync(script, gh + lines.slice(0, last).join('\n') + '\necho "as_of=$as_of"\n');
  const r = spawnSync(process.env.BASH || 'bash', ['--noprofile', '--norc', slash(script)], { encoding: 'utf8', env: { ...process.env, ...(process.platform === 'win32' && { TAR_OPTIONS: '--force-local' }), RUNNER_TEMP: slash(work), PACKAGE: slash(path.resolve(folder)) } });
  return { status: r.status, said: r.stdout + r.stderr, store: path.join(work, 'official-store'), asOf: /^as_of=(.+)$/m.exec(r.stdout)?.[1] ?? null };
}
module.exports = { openStore };
