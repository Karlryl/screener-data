#!/usr/bin/env node
'use strict';
/**
 * scripts/official-store-inputs.js: brings the input folder of the official store to one data day (W17 step 10; rules in lib/official-store-inputs.js).
 *
 *   node scripts/official-store-inputs.js --dir <input folder> --work <scratch folder> --as-of YYYY-MM-DD --snapshots <dir> --prices <prices/YYYY-MM-DD.json>
 *     [--watchlist watchlist.json] [--fx external-data/official-fx.json] [--minutes 330] [--requests 60000]
 *
 * The first call reads all firms, every later one what is new. The contact comes from the setting SEC_CONTACT.
 * Exit 0: the folder is complete for the day (firms on the open list are named and left out of the store). 3: the time or the requests of this
 * call are used up, or the index of the day is not published yet; call again. 1: refused by the source or a step failed; what was read is kept. 2: wrong arguments.
 */
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { limiter, startBudget, reader, EXIT_BUDGET } = require('../lib/official-store-net.js');
const { collect } = require('../lib/official-store-inputs.js');
const ROOT = path.join(__dirname, '..');

/** Runs one of the existing scripts behind the common limiter. */
function runner(state) {
  return (name, args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--max-old-space-size=6000', '-r', path.join(ROOT, 'lib', 'official-store-net.js'), path.join(__dirname, name), ...args], { env: { ...process.env, OFFICIAL_STORE_NET: state }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out = (out + d).slice(-2000000); }); child.stderr.on('data', (d) => { err = (err + d).slice(-2000000); });
    child.on('error', reject); child.on('close', (code) => resolve({ code: code ?? 1, out, err }));
  });
}

async function main(argv) {
  const opt = { watchlist: path.join(ROOT, 'watchlist.json'), fx: path.join(ROOT, 'external-data', 'official-fx.json'), minutes: '330', requests: '60000' };
  const names = { '--dir': 'dir', '--work': 'work', '--as-of': 'asOf', '--snapshots': 'snapshots', '--prices': 'prices', '--watchlist': 'watchlist', '--fx': 'fx', '--minutes': 'minutes', '--requests': 'requests' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (['dir', 'work', 'snapshots', 'prices'].some((k) => !opt[k]) || !/^\d{4}-\d{2}-\d{2}$/.test(opt.asOf || '') || !(Number(opt.minutes) > 0) || !(Number(opt.requests) > 0)) { console.error('usage: see the head of scripts/official-store-inputs.js'); return 2; }
  const agent = assertSecContact(), state = path.resolve(opt.work, 'net.json');
  fs.mkdirSync(path.resolve(opt.work), { recursive: true });
  startBudget(state, { minutes: Number(opt.minutes), requests: Number(opt.requests) });
  const limit = limiter(state), result = await collect({ dir: path.resolve(opt.dir), work: path.resolve(opt.work), asOf: opt.asOf, now: Date.now, watch: JSON.parse(fs.readFileSync(opt.watchlist, 'utf8')).stocks,
    snapshots: path.resolve(opt.snapshots), prices: path.resolve(opt.prices), fx: opt.fx, get: reader(limit, agent), run: runner(state), log: (text) => console.log(new Date().toISOString() + ' ' + text + ', requests ' + limit.state().requests) });
  console.log(JSON.stringify({ asOf: opt.asOf, complete: result.complete, missing: result.missing, openFirms: Object.keys(result.open).length, open: result.open, requests: limit.state().requests, stopped: result.stopped }, null, 1));
  return result.complete ? 0 : EXIT_BUDGET;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error('::error::' + e.message); process.exitCode = 1; });
module.exports = { main };
