'use strict';

// Execute the real daily puller's main() with an in-memory cache and HTTP replies.
// No dependency may escape this allowlist into live filesystem/network operations.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const ROOT = path.resolve(__dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts/pull-insider-form4-daily.js');
const CALENDAR = path.join(ROOT, 'configs/edgar-holidays.json');

function loadDaily({ now = '2026-09-26T07:00:00Z', cursor = '20260904',
  env = {}, responses = {}, hits = {}, source = fs.readFileSync(SCRIPT, 'utf8'),
  byTicker = {}, indexGaps = [], parse = () => [], formType = '4', listed = null, listings = {},
  companyResponses = {}, companyBodies = {}, formBodies = {}, watchlistCik = '0000000001' } = {}) {
  // Directory listings, titled like SEC's. `listed` is the quarter listing: null = every day
  // of the quarter is listed; an array of YYYYMMDD = only those; a number = that HTTP status.
  // `listings` overrides any folder by its path below daily-index/ ('2027/QTR1/', '2027/', ''):
  // a number = HTTP status, a string = raw 200 body, an array = the href entries listed.
  // Defaults: a year folder lists QTR1-4, the root lists 1993-2030.
  const requests = [], writes = [], logs = [], order = [];
  const attempts = new Map();
  const initial = { lastIndexedDate: cursor, byTicker, indexGaps };
  // P280: the real archive module, but always writing to a fresh temp dir (never the
  // repo's external-data/archive/). order[] records archive vs cache writes.
  const archive = require('../../lib/form4-cache-archive.js');
  const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'form4-daily-archive-'));
  const epoch = Date.parse(now);
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [epoch])); }
    static now() { return epoch; }
  }
  const cachePath = path.join(ROOT, 'external-data/sec-form4-cache.json');
  const files = new Map([
    [path.join(ROOT, 'watchlist.json'), { stocks: [{ ticker: 'AAA' }] }],
    [path.join(ROOT, 'external-data/sec-ticker-cik-map.json'),
      { byTicker: { AAA: { cik: watchlistCik, name: 'Fixture issuer' } } }],
  ]);
  const deps = {
    fs: {
      existsSync(file) {
        assert.equal(file, path.join(ROOT, 'external-data'));
        return true;
      },
      readFileSync(file) {
        assert.ok(files.has(file), 'Unexpected filesystem read: ' + file);
        return JSON.stringify(files.get(file));
      },
    },
    path,
    zlib: {},
    https: {
      get(url, options, callback) {
        requests.push(url);
        const match = /\/(form|company)\.(\d{8})\.idx$/.exec(url);
        const dir = /\/daily-index\/((\d{4})\/(?:QTR([1-4])\/)?)?$/.exec(url);
        assert.ok(match || dir || /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\//.test(url),
          'Unexpected HTTP request: ' + url);
        const kind = match && match[1];
        const date = match && match[2];
        const rel = dir ? (dir[1] ?? '') : null;
        const own = dir && Object.hasOwn(listings, rel);
        const spec = dir ? (own ? listings[rel] : dir[3] ? listed : null) : null;
        const reply = date ? (kind === 'form' ? responses[date] ?? 200 : companyResponses[date] ?? 404)
          : typeof spec === 'number' ? spec : 200;
        const key = kind + ':' + date;
        const attempt = attempts.get(key) ?? 0;
        attempts.set(key, attempt + 1);
        const status = Array.isArray(reply) ? reply[Math.min(attempt, reply.length - 1)] : reply;
        let body = '<ownershipDocument/>';
        if (date) {
          if (kind === 'form') {
            body = formBodies[date] ?? ('Description:           Daily Index of EDGAR Dissemination Feed by Form Type\n' +
              'Form Type   Company Name                                                  CIK\n' +
              '      Date Filed  File Name\n' + '-'.repeat(145) + '\n' +
              Array.from({ length: hits[date] ?? 1 }, (_, i) =>
                `${formType} Fixture issuer 1 ${date} edgar/data/1/${date}-${i}.txt`).join('\n'));
          } else {
            const header = 'Company Name'.padEnd(62) + 'Form Type   CIK';
            body = companyBodies[date] ?? ('Description:           Daily Index of EDGAR Dissemination Feed by Company Name\n' +
              `Last Data Received:    ${date}\n\n${header}\n      Date Filed  File Name\n${'-'.repeat(145)}\n` +
              Array.from({ length: hits[date] ?? 1 }, (_, i) =>
                'Fixture issuer'.padEnd(62) + formType.padEnd(12) + '1'.padEnd(10) +
                date.padEnd(12) + `edgar/data/1/${date}-${i}.txt`).join('\n'));
          }
        } else if (dir && typeof spec === 'string') {
          body = spec;
        } else if (dir) {
          let entries;
          if (Array.isArray(spec)) entries = own ? spec : spec.map(d => /\.idx$/.test(d) ? d : `form.${d}.idx`);
          else if (dir[3]) {
            entries = [];
            for (let t = Date.UTC(+dir[2], (dir[3] - 1) * 3, 1); new Date(t).getUTCMonth() < dir[3] * 3 &&
              new Date(t).getUTCFullYear() === +dir[2]; t += 86400000) {
              entries.push(`form.${new Date(t).toISOString().slice(0, 10).replace(/-/g, '')}.idx`);
            }
          } else if (dir[2]) entries = ['QTR1/', 'QTR2/', 'QTR3/', 'QTR4/'];
          else entries = Array.from({ length: 38 }, (_, i) => `${1993 + i}/`);
          body = `<title>Directory listing of daily-index/${rel}</title>\n` +
            entries.map(e => `<tr><td><a href="${e}">${e}</a></td></tr>`).join('\n');
        }
        const request = new EventEmitter();
        request.setTimeout = () => request;
        request.destroy = () => {};
        queueMicrotask(() => {
          const response = new EventEmitter();
          response.statusCode = status;
          response.headers = {};
          response.resume = () => {};
          callback(response);
          response.emit('data', Buffer.from(body));
          response.emit('end');
        });
        return request;
      },
    },
    '../lib/atomic-write.js': {
      writeFileAtomic(file, body) {
        assert.equal(file, cachePath, 'Unexpected cache destination');
        order.push('cache');
        writes.push(JSON.parse(body));
      },
    },
    './pull-insider-form4.js': {
      ladeForm4Cache: () => archive.expandCache(structuredClone(initial)),
      parseForm4Xml: parse,
    },
    '../lib/form4-cache-archive.js': Object.assign({}, archive, {
      archiveThenCap(opts) {
        const res = archive.archiveThenCap(Object.assign({}, opts, { archiveDir }));
        if (res.appended) order.push('archive');
        return res;
      },
    }),
    '../lib/sec-user-agent': { secUserAgent: () => 'offline-test' },
    '../lib/sec-rate-limit.js': { RATE_DELAY_MS: 0, RATE_LIMIT_BACKOFF_MS: 0 },
    '../configs/edgar-holidays.json': JSON.parse(fs.readFileSync(CALENDAR, 'utf8')),
  };
  const mod = { exports: {} };
  vm.runInNewContext(source, {
    require(id) {
      assert.ok(Object.hasOwn(deps, id), 'Unexpected dependency: ' + id);
      return deps[id];
    },
    module: mod, __dirname: path.dirname(SCRIPT), Buffer, Date: Clock,
    process: { env: { DAYS: '5', ...env }, exit(code) { throw Object.assign(new Error('exit'), { exitCode: code }); } },
    console: Object.fromEntries(['log', 'warn', 'error'].map(k => [k, (...args) => logs.push(args.join(' '))])),
    setTimeout: callback => queueMicrotask(callback),
  }, { filename: SCRIPT });
  return {
    api: mod.exports, requests, writes, logs, order, archiveDir,
    async run() {
      let exit = 0;
      try { await mod.exports.main(); }
      catch (error) {
        if (!Object.hasOwn(error, 'exitCode')) throw error;
        exit = error.exitCode;
      }
      return { exit, requests, writes, logs, cursor: writes.at(-1)?.lastIndexedDate,
        indexDates: requests.flatMap(url => /\/(?:form|company)\.(\d{8})\.idx$/.exec(url)?.slice(1) ?? []),
        filingFetches: requests.filter(url => url.endsWith('.txt')).length };
    },
  };
}

module.exports = { loadDaily, SCRIPT, CALENDAR };
