'use strict';
// Codex review of b1344b38 (P2) and the self-audit of 14.12.2026 that followed: every SEC request on the board path
// ends by one absolute deadline (redirects included), nothing waits past the refresh budget, and the process exits
// once the manifest is written.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('node:https');

const ROOT = path.join(__dirname, '..');

// One virtual clock for the whole file: Date.now and the global timers are driven by hand and only move forward,
// because get() keeps its request pacing in module state.
const real = { now: Date.now, setTimeout: global.setTimeout, clearTimeout: global.clearTimeout };
let now = 1_900_000_000_000, timerId = 0;
const queue = new Map();
function useVirtualClock() {
  Date.now = () => now;
  global.setTimeout = (fn, ms) => { const t = { id: ++timerId, at: now + Math.max(0, ms | 0), fn, unref() { return t; } }; queue.set(t.id, t); return t; };
  global.clearTimeout = t => { if (t) queue.delete(t.id); };
}
function useRealClock() { Date.now = real.now; global.setTimeout = real.setTimeout; global.clearTimeout = real.clearTimeout; }
async function settle(promise) {
  let settled = false, value, error;
  promise.then(v => { settled = true; value = v; }, e => { settled = true; error = e; });
  for (let i = 0; i < 1000 && !settled; i++) {
    for (let j = 0; j < 30; j++) await Promise.resolve();
    if (settled || !queue.size) continue;
    const next = [...queue.values()].sort((a, b) => a.at - b.at)[0];
    queue.delete(next.id); now = Math.max(now, next.at); next.fn();
  }
  return { settled, value, error };
}

// HTTPS stub: every answer arrives after `delayMs`; the first `redirects` answers are 302 within sec.gov.
function slowSec({ redirects, delayMs }) {
  const original = https.get;
  const calls = [];
  https.get = (url, options, respond) => {
    const n = calls.length, req = new EventEmitter(), call = { url: String(url), destroyed: false, closed: false };
    calls.push(call);
    let idle;
    req.setTimeout = (ms, fn) => { idle = setTimeout(fn, ms); return req; };
    req.destroy = () => { call.destroyed = true; req.emit('close'); return req; };
    req.on('close', () => { call.closed = true; clearTimeout(idle); clearTimeout(answer); });
    const answer = setTimeout(() => {
      const res = new EventEmitter();
      res.statusCode = n < redirects ? 302 : 200;
      res.headers = n < redirects ? { location: '/redirect-' + n } : {};
      res.resume = () => { req.emit('close'); return res; };
      respond(res);
      if (n >= redirects) { res.emit('data', Buffer.from('{}')); res.emit('end'); req.emit('close'); }
    }, delayMs);
    return req;
  };
  return { calls, restore() { https.get = original; } };
}

(async () => {
  const { _get: get, main } = require('../pull-sec-xbrl.js');

  useVirtualClock();
  try {
    // 1. Five redirects of 29 s each (174 s in all, reproduced by Codex) end at the 120-second total deadline, and
    // the request in flight then is destroyed, not left open.
    {
      const net = slowSec({ redirects: 5, delayMs: 29000 });
      try {
        const start = now;
        const r = await settle(get('https://data.sec.gov/start', null, 0, true));
        assert.ok(r.settled, 'the request settles');
        assert.match(String(r.error?.message), /total timeout/, 'the redirect chain is cut by the total deadline');
        assert.ok(now - start <= 120000, 'ended after ' + (now - start) + ' ms, not later than 120 s');
        assert.ok(net.calls.at(-1).destroyed, 'the request in flight at the deadline is destroyed');
        assert.ok(net.calls.every(c => c.closed), 'no request of the chain stays open');
      } finally { net.restore(); }
    }

    // 2. An earlier absolute deadline from the caller wins over the 120 seconds, through every redirect; a deadline
    // already passed starts no request.
    {
      now += 60000;
      const net = slowSec({ redirects: 2, delayMs: 4000 });
      try {
        const start = now;
        const r = await settle(get('https://data.sec.gov/start', null, 0, true, start + 10000));
        assert.match(String(r.error?.message), /total timeout/);
        assert.ok(now - start <= 10000, 'the caller deadline holds across redirects (' + (now - start) + ' ms)');
        const before = net.calls.length;
        const late = await settle(get('https://data.sec.gov/start', null, 0, true, now - 1));
        assert.match(String(late.error?.message), /total timeout/, 'a passed deadline rejects');
        assert.equal(net.calls.length, before, 'a passed deadline starts no request');
      } finally { net.restore(); }
    }

    // 3. A fast chain is unchanged: three redirects of 1 s each still deliver the body.
    {
      now += 60000;
      const net = slowSec({ redirects: 3, delayMs: 1000 });
      try {
        const r = await settle(get('https://data.sec.gov/start', null, 0, true));
        assert.equal(r.error, undefined);
        assert.equal(r.value.body, '{}');
        assert.equal(net.calls.length, 4);
      } finally { net.restore(); }
    }
  } finally { useRealClock(); }

  const temp = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'sec-board-time-'));
  try {
    const cacheDir = path.join(temp, 'cache'), historyDir = path.join(temp, 'history');
    fs.mkdirSync(cacheDir); fs.mkdirSync(path.join(historyDir, '2026-12-11'), { recursive: true });
    const firm = { ticker: 'SLOW', cik: '0000000021' };
    fs.writeFileSync(path.join(historyDir, '2026-12-11', 'board.json'), JSON.stringify({ cohort: { profitable: [{ ticker: 'SLOW' }], unprofitable: [] } }));
    const freshManifest = () => fs.writeFileSync(path.join(cacheDir, '_manifest.json'), JSON.stringify({ entries: {}, lastIndexDay: '2026-12-11' }));
    const base = { cacheDir, boardHistoryDir: historyDir, now: new Date('2026-12-12T12:00:00Z'), calendar: {}, lagTickers: [],
      argv: ['node', 'pull-sec-xbrl.js', '--board-targeted', '--max', '5'] };

    // 4. Every board request carries a deadline no later than the hard stop at 9 minutes (the step is killed at 10)
    // and no later than 120 s after it starts; a 429 backoff that would end past the 7.5-minute budget is skipped,
    // because no request starts after the budget anyway.
    freshManifest();
    const startedAt = Date.now() - 7.4 * 60000;
    const requests = [], sleeps = [];
    await main({ ...base, startedAt, fetchSecTickers: async () => new Map([[firm.ticker, firm]]),
      sleep: async ms => { sleeps.push(ms); },
      get: async (url, _ims, _depth, _compressed, stopAt) => {
        requests.push({ at: Date.now(), stopAt });
        if (url.includes('/company.')) return { notFound: true };
        const e = new Error('HTTP 429'); e.statusCode = 429; throw e;
      } });
    assert.ok(requests.length >= 2, 'index days and the companyfacts body were requested');
    assert.ok(requests.every(r => Number.isFinite(r.stopAt)), 'every board request carries an absolute deadline');
    assert.ok(requests.every(r => r.stopAt <= startedAt + 9 * 60000), 'no request may run past the hard stop at 9 minutes');
    assert.ok(requests.every(r => r.stopAt <= r.at + 120000), 'no request deadline lies more than 120 s after its start');
    assert.ok(!sleeps.includes(30000), 'no 30-second 429 backoff that would end past the budget');

    // 5. Within the budget the 429 backoff stays.
    freshManifest();
    const early = [];
    await main({ ...base, startedAt: Date.now(), fetchSecTickers: async () => new Map([[firm.ticker, firm]]),
      sleep: async ms => { early.push(ms); },
      get: async url => { if (url.includes('/company.')) return { notFound: true }; const e = new Error('HTTP 429'); e.statusCode = 429; throw e; } });
    assert.ok(early.includes(30000), 'a 429 early in the run still backs off 30 s');

    // 6. A SEC ticker list that never answers does not hold the refresh.
    freshManifest();
    const hung = await Promise.race([
      main({ ...base, startedAt: Date.now(), tickerListTimeoutMs: 50, fetchSecTickers: () => new Promise(() => {}),
        sleep: async () => {}, get: async () => ({ notFound: true }) }).then(() => 'done'),
      new Promise(r => setTimeout(() => r('hung'), 5000)),
    ]);
    assert.equal(hung, 'done', 'the ticker list is cut after its timeout');
    assert.ok(fs.existsSync(path.join(cacheDir, '_manifest.json')), 'the manifest is still written');

    // 7. The command exits once the manifest is written, even when the ticker list request still holds a socket open
    // (discovery/sec-tickers.js has only an idle timeout).
    const childCache = path.join(temp, 'child-cache');
    fs.mkdirSync(childCache);
    const preload = path.join(temp, 'open-socket.js');
    fs.writeFileSync(preload, `'use strict';
const https = require('node:https');
const { EventEmitter } = require('node:events');
https.get = (url, options, respond) => {
  const req = new EventEmitter();
  req.setTimeout = () => req; req.destroy = () => req;
  setImmediate(() => {
    const res = new EventEmitter();
    const tickers = String(url).includes('company_tickers');
    res.statusCode = tickers ? 200 : 404; res.headers = {}; res.resume = () => res;
    respond(res);
    if (tickers) { setInterval(() => {}, 1000); res.emit('data', Buffer.from('{}')); res.emit('end'); }
  });
  return req;
};
`);
    const env = { ...process.env, SEC_QUARTERS_CACHE_DIR: childCache, RUN_DATE_UTC: '2026-12-12' };
    delete env.SEC_CONTACT; delete env.GITHUB_OUTPUT;
    const child = spawnSync(process.execPath, ['-r', preload, path.join(ROOT, 'pull-sec-xbrl.js'), '--board-targeted', '--max', '5'],
      { cwd: ROOT, env, encoding: 'utf8', timeout: 20000 });
    assert.notEqual(child.error?.code, 'ETIMEDOUT', 'the command exits although a socket is still open');
    assert.equal(child.status, 0, child.stderr.slice(-500));
    // The stubbed list is empty, so the refresh ends at its own guard (cache kept) and then must exit.
    assert.match(child.stdout + child.stderr, /SEC board CIK list unavailable; compact cache retained/, 'the child ran the refresh to its end');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  console.log('sec-board-time-bounds: redirect chain, caller deadline, hard stop, 429 backoff, ticker list and exit bounded');
})().catch(e => { console.error(e); process.exitCode = 1; });
