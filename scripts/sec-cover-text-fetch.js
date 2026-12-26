'use strict';
/**
 * scripts/sec-cover-text-fetch.js: the printed cover passage around each share count (W17 b4, shadow).
 *
 *   node scripts/sec-cover-text-fetch.js --shares <dir with listings.json and shares.ndjson.gz> --out <dir>
 *
 * Reads the start of each main document and stops the transfer once the counts and the text after them have arrived. Keeps
 * accession, URL, the passages and a state in <out>/cover.ndjson, one firm per line; no document is stored. A firm with a line
 * is not fetched again, a failed one is. At most two requests a second; three refusals (403, 429) or failures in a row stop.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { coverText, findCount, passageOf, printedCount } = require('../lib/sec-cover-own-shares.js');

const PAUSE_MS = 500, STEP = 48 * 1024, MAX_BYTES = 5 * 1024 * 1024, AFTER = 400, FAR = 20000;
const SELECTED = new Set(['class-not-listed', 'class-missing-on-cover']);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const documentUrl = (cik, accn, file) => 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + accn.replace(/-/g, '') + '/' + file;

/**
 * The firms of the boards whose cover has to be read: a full value, or an empty one that still allows a lower bound.
 * @param {string} dir Folder with listings.json and shares.ndjson.gz.
 * @returns {object[]} Official-share results, one per firm.
 */
function selectedFirms(dir) {
  const listings = JSON.parse(fs.readFileSync(path.join(dir, 'listings.json'), 'utf8'));
  const board = new Set(listings.filter((row) => row.board && row.cik).map((row) => row.cik));
  const firms = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'shares.ndjson.gz'))).toString('utf8').trim().split('\n').map((line) => JSON.parse(line));
  return firms.filter((firm) => board.has(firm.cik) && (firm.value !== null || SELECTED.has(firm.reason)));
}

/**
 * Reads a response until the passages are complete.
 * @param {Response} response The main document. @param {object[]} rows Classes of an official-share result; each is looked for with its printed count.
 * @returns {Promise<{bytes: number, passages: Array<{class: string, value: number, passage: (string|null)}>}>} Passages with the printed count they belong to.
 */
async function readCover(response, rows) {
  const classes = rows.map((c) => ({ class: c.class, value: printedCount(c) }));
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let html = '', checked = 0, bytes = 0, text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (!done) { bytes += value.length; html += decoder.decode(value, { stream: true }); }
    if (done || bytes - checked >= STEP || bytes >= MAX_BYTES) {
      checked = bytes; text = coverText(html);
      const first = classes.map((c) => findCount(text, c.value)[0]?.at);
      const all = first.every((at) => at !== undefined && text.length >= at + AFTER);
      const passed = first.some((at) => at !== undefined && text.length >= at + FAR);
      if (done || all || passed || bytes >= MAX_BYTES) break;
    }
  }
  await reader.cancel().catch(() => {});
  return { bytes, passages: classes.map((c) => ({ class: c.class, value: c.value, passage: passageOf(text, c.value) })) };
}

async function main(argv) {
  const opt = {}, names = { '--shares': 'shares', '--out': 'out' };
  for (let i = 0; i < argv.length; i += 2) { if (!names[argv[i]] || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[names[argv[i]]] = argv[i + 1]; }
  if (!opt.shares || !opt.out) { console.error('Required: --shares --out'); return 2; }
  const agent = assertSecContact(), target = path.join(opt.out, 'cover.ndjson');
  fs.mkdirSync(opt.out, { recursive: true });
  const done = new Set(fs.existsSync(target) ? fs.readFileSync(target, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).map((row) => row.cik + '|' + row.accn) : []);
  const firms = selectedFirms(opt.shares), todo = firms.filter((firm) => !done.has(firm.cik + '|' + firm.accn));
  console.log(JSON.stringify({ selected: firms.length, cached: firms.length - todo.length, toRead: todo.length }));
  let failed = 0, last = 0, read = 0, errors = 0;
  for (const firm of todo) {
    const url = documentUrl(firm.cik, firm.accn, firm.document);
    let result = null, problem = null;
    for (let attempt = 0; attempt < 2 && !result; attempt++) {
      await sleep(Math.max(0, last + PAUSE_MS - Date.now())); last = Date.now();
      const control = new AbortController(), timer = setTimeout(() => control.abort(), 90000);
      try {
        const response = await fetch(url, { headers: { 'User-Agent': agent }, signal: control.signal });
        if (!response.ok) { problem = 'HTTP ' + response.status; await response.body?.cancel(); if (response.status === 404) break; await sleep(15000); } else result = await readCover(response, firm.classes);
      } catch (error) { problem = error.name + ': ' + (error.cause?.code || error.message); await sleep(3000); } finally { clearTimeout(timer); control.abort(); }
    }
    if (!result) {
      errors++; console.error(firm.cik + ' ' + firm.accn + ' ' + problem);
      if (++failed >= 3) { console.error('three failures in a row, stopped'); return 1; }
      continue;
    }
    failed = 0;
    const state = result.passages.every((row) => row.passage) ? 'found' : 'not-found';
    fs.appendFileSync(target, JSON.stringify({ cik: firm.cik, name: firm.name, accn: firm.accn, url, state, bytes: result.bytes, classes: result.passages }) + '\n');
    if (++read % 100 === 0) console.log(new Date().toISOString() + ' ' + read + ' of ' + todo.length);
  }
  console.log(JSON.stringify({ read, errors }));
  return errors ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { selectedFirms, readCover };
