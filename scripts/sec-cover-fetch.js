'use strict';
/**
 * scripts/sec-cover-fetch.js: cover page facts of all SEC filers from the monthly bulk files (W17 step 5b, shadow).
 *
 * Source: SEC "Financial Statement and Notes" data sets, one zip a month. Unlike companyfacts they keep the dimensions, so the
 * share classes of a cover page are complete. Only four of the ten tables are read, by byte range, and streamed: nothing but the
 * few wanted rows reaches the disk (a month is up to 330 MB packed, the kept rows about 1 MB).
 *
 *   node scripts/sec-cover-fetch.js --out <cache dir> --months 2025-12,2026-01,...
 *
 * Output per month: <out>/fsn/<YYYY-MM>.json.gz { month, source, lastModified, sub, num, txt, dim } with rows as objects.
 * A month already there is not fetched again. Exit 1 when a month could not be read completely, 2 on wrong arguments.
 */
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), https = require('node:https');
const { assertSecContact } = require('../lib/sec-user-agent.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');
const zip = require('../lib/zip-stream.js');

const BASE = 'https://www.sec.gov/files/dera/data/financial-statement-notes-data-sets/';
const PAUSE_MS = 500;
const FORMS = /^(10-K|10-Q|10-KT|10-QT|20-F|40-F)(\/A)?$/;
const NUM_TAGS = new Set(['EntityCommonStockSharesOutstanding', 'CommonStockSharesOutstanding', 'StockholdersEquityNoteStockSplitConversionRatio1']);
const TXT_TAGS = new Set(['TradingSymbol', 'Security12bTitle', 'Security12gTitle', 'SecurityExchangeName', 'NoTradingSymbolFlag', 'StockholdersEquityReverseStockSplit', 'StockholdersEquityNoteStockSplit']);
const KEEP = {
  sub: ['adsh', 'cik', 'name', 'form', 'period', 'filed', 'accepted', 'prevrpt', 'instance', 'nciks', 'aciks'],
  num: ['adsh', 'tag', 'ddate', 'qtrs', 'uom', 'dimh', 'iprx', 'value', 'coreg', 'dcml', 'datp'],
  txt: ['adsh', 'tag', 'ddate', 'qtrs', 'iprx', 'dimh', 'coreg', 'value'],
  dim: ['dimhash', 'segments', 'segt'],
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Splits a byte stream into lines and hands every row that passes the test on as an object.
 * @param {string[]} keep Columns to keep; every one must exist in the header line.
 * @param {(row: object) => boolean} wanted Test on the kept columns.
 * @param {(line: string) => boolean} [quick] Cheap test on the raw line before it is split.
 * @returns {{push: (chunk: Buffer) => void, end: () => {rows: object[], lines: number}}} The reader.
 */
function tsvReader(keep, wanted, quick = () => true) {
  let rest = '', columns = null, lines = 0;
  const rows = [], decoder = new (require('node:string_decoder').StringDecoder)('utf8');
  const line = (text) => {
    if (!columns) {
      const head = text.replace(/\r$/, '').split('\t');
      columns = keep.map((name) => { const i = head.indexOf(name); if (i < 0) throw new Error('[sec-cover] column missing in the bulk file: ' + name); return i; });
      return;
    }
    lines++;
    if (!quick(text)) return;
    const cells = text.replace(/\r$/, '').split('\t'), row = {};
    keep.forEach((name, i) => { row[name] = cells[columns[i]] ?? ''; });
    if (wanted(row)) rows.push(row);
  };
  return {
    push(chunk) {
      const text = rest + decoder.write(chunk);
      let from = 0;
      for (let at; (at = text.indexOf('\n', from)) >= 0; from = at + 1) line(text.slice(from, at));
      rest = text.slice(from);
    },
    end() { rest += decoder.end(); if (rest) line(rest); if (!columns) throw new Error('[sec-cover] empty table'); return { rows, lines }; },
  };
}

function request(url, agent, range) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': agent, Range: 'bytes=' + range[0] + '-' + range[1] } }, (res) => {
      if (res.statusCode !== 206) { res.destroy(); return reject(new Error('HTTP ' + res.statusCode + ' ' + url)); }
      return resolve(res);
    });
    req.on('error', reject); req.setTimeout(120000, () => req.destroy(new Error('timeout ' + url)));
  });
}
async function bytes(url, agent, range) { const out = []; for await (const c of await request(url, agent, range)) out.push(c); return Buffer.concat(out); }

/** Streams one zip entry through the reader; a short or damaged entry throws, because fewer rows would look like fewer firms. */
async function entryRows(url, agent, entry, end, reader) {
  const head = await bytes(url, agent, [entry.lfhOffset, entry.lfhOffset + 29]);
  if (head.readUInt32LE(0) !== 0x04034b50 || entry.methode !== 8) throw new Error('[sec-cover] unexpected zip entry ' + entry.name);
  const start = entry.lfhOffset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  const inflate = zlib.createInflateRaw(), res = await request(url, agent, [start, Math.min(end, start + entry.compressedSize - 1)]);
  let size = 0;
  res.on('error', (e) => inflate.destroy(e)); res.on('aborted', () => inflate.destroy(new Error('connection closed early')));
  res.pipe(inflate);
  for await (const chunk of inflate) { size += chunk.length; reader.push(chunk); }
  if (size !== entry.uncompressedSize) throw new Error('[sec-cover] ' + entry.name + ' incomplete: ' + size + ' of ' + entry.uncompressedSize);
  return reader.end();
}

/**
 * Opens one archive of the notes data sets by its byte ranges.
 * @param {string} name Month YYYY-MM or quarter YYYYqN. @param {string} agent User agent.
 * @returns {Promise<{url: string, lastModified: string|null, table: function(string, string[], function(object): boolean, function(string): boolean=): Promise<{rows: object[], lines: number}>}>} table() streams one table.
 */
async function openArchive(name, agent) {
  const url = BASE + name.replace('-', '_') + '_notes.zip';
  const probe = await request(url, agent, [0, 0]), size = Number(/\/(\d+)$/.exec(probe.headers['content-range'] || '')?.[1]), lastModified = probe.headers['last-modified'] || null;
  probe.resume();
  if (!size) throw new Error('[sec-cover] no size for ' + url);
  await sleep(PAUSE_MS);
  const pointer = zip.leseVerzeichnisZeiger(await bytes(url, agent, [Math.max(0, size - zip.EOCD_MAX_SUCHE), size - 1]), size);
  await sleep(PAUSE_MS);
  const entries = zip.leseVerzeichnis(await bytes(url, agent, [pointer.cdOffset, pointer.cdOffset + pointer.cdGroesse - 1]), pointer.anzahl);
  const table = async (part, keep, wanted, quick) => {
    const entry = entries.find((e) => e.name === part + '.tsv');
    if (!entry) throw new Error('[sec-cover] ' + part + '.tsv missing in ' + name);
    for (let attempt = 1; ; attempt++) {
      await sleep(PAUSE_MS * attempt * attempt);
      try { return await entryRows(url, agent, entry, size - 1, tsvReader(keep, wanted, quick)); } catch (e) { if (attempt === 3) throw e; console.error(name + ' ' + part + ': ' + e.message + ', attempt ' + (attempt + 1)); }
    }
  };
  return { url, lastModified, table };
}

/** One month: the filings, their cover and split facts, and the dimensions those facts name. */
async function fetchMonth(month, agent) {
  const archive = await openArchive(month, agent), { url, lastModified } = archive, table = (part, ...tests) => archive.table(part, KEEP[part], ...tests);
  const sub = await table('sub', (r) => FORMS.test(r.form)), known = new Set(sub.rows.map((r) => r.adsh));
  const num = await table('num', (r) => NUM_TAGS.has(r.tag) && known.has(r.adsh), (l) => l.includes('StockSharesOutstanding\t') || l.includes('StockSplitConversionRatio1\t'));
  const txt = await table('txt', (r) => TXT_TAGS.has(r.tag) && known.has(r.adsh), (l) => /\t(TradingSymbol|Security12[bg]Title|SecurityExchangeName|NoTradingSymbolFlag|StockholdersEquity(Reverse|Note)StockSplit)\t/.test(l.slice(0, 120)));
  for (const r of txt.rows) r.value = r.value.slice(0, 400);
  const used = new Set([...num.rows, ...txt.rows].map((r) => r.dimh));
  const dim = await table('dim', (r) => used.has(r.dimhash));
  return { month, source: url, lastModified, lines: { sub: sub.lines, num: num.lines, txt: txt.lines, dim: dim.lines }, sub: sub.rows, num: num.rows, txt: txt.rows, dim: dim.rows };
}

async function main(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i += 2) { if (!['--out', '--months'].includes(argv[i]) || argv[i + 1] === undefined) { console.error('unknown or incomplete argument: ' + argv[i]); return 2; } opt[argv[i].slice(2)] = argv[i + 1]; }
  const months = (opt.months || '').split(',').filter(Boolean);
  if (!opt.out || !months.length || months.some((m) => !/^\d{4}-\d{2}$/.test(m))) { console.error('missing arguments: --out and --months YYYY-MM,... are required'); return 2; }
  const agent = assertSecContact();
  fs.mkdirSync(path.join(opt.out, 'fsn'), { recursive: true });
  for (const month of months) {
    const target = path.join(opt.out, 'fsn', month + '.json.gz');
    if (fs.existsSync(target)) { console.log(month + ' cached'); continue; }
    const data = await fetchMonth(month, agent);
    writeFileAtomic(target, zlib.gzipSync(JSON.stringify(data)));
    console.log(JSON.stringify({ month, filings: data.sub.length, num: data.num.length, txt: data.txt.length, dim: data.dim.length, lines: data.lines }));
  }
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { tsvReader, openArchive, FORMS };
