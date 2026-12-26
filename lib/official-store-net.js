'use strict';
/**
 * lib/official-store-net.js: the one way of the official store to the network (W17 step 10).
 *
 * One limiter for everything a run fetches: a common gap between two requests, a common budget of requests and time, a pause that
 * doubles after every refusal (403, 429, 5xx, no answer) and an end after MAX_REFUSALS in a row. The count stands in a file, because
 * the existing fetch scripts run as processes of their own, one after another: loaded with `node -r` and OFFICIAL_STORE_NET set, this
 * file puts the same limiter in front of their fetch() and https.get(). An empty budget ends such a process with exit 3, refusals with 1.
 */
const fs = require('node:fs'), https = require('node:https'), { EventEmitter } = require('node:events');
const { writeFileAtomic } = require('./atomic-write.js');

/** Seven requests a second at most; SEC allows ten. */
const GAP_MS = 150, BACKOFF_MS = 30000, MAX_REFUSALS = 4, EXIT_BUDGET = 3;
const refusal = (status) => !status || status === 403 || status === 429 || status >= 500;

/** Whether an address belongs to SEC and is encrypted; the contact goes nowhere else. */
const isSec = (url) => { const { protocol, hostname } = new URL(url); return protocol === 'https:' && (hostname === 'sec.gov' || hostname.endsWith('.sec.gov')); };
/** Name and code of an error, never its text: fetch() quotes a header it refuses, and that header is the contact. */
const kindOf = (e) => [e.name, e.code || e.cause?.code].filter((x) => typeof x === 'string').join(' ');

/** Thrown when the run has to end before it is finished; `budget` is an orderly end, `refused` one that somebody has to look at. */
class NetStop extends Error { constructor(why, message) { super(message); this.why = why; } }

/**
 * The limiter over one state file.
 * @param {string} file State file, shared by all processes of a run. @param {{now?: function(): number, sleep?: function(number): Promise<void>}} [clock] Test seams.
 * @returns {{slot: function(): Promise<number>, answered: function(number, string|null, number=): void, state: function(): object}} slot() waits for the next request, throws NetStop or gives its start; answered() books its status.
 *   An answer to a request that was on its way before the last refusal changes nothing: four lanes refused at once are one refusal.
 */
function limiter(file, { now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8')), write = (s) => writeFileAtomic(file, JSON.stringify(s));
  let queue = Promise.resolve();
  const next = async () => {
    for (;;) {
      const s = read(), at = Math.max(s.last + GAP_MS, s.blockedUntil || 0);
      if (s.refusals >= MAX_REFUSALS) throw new NetStop('refused', s.refusals + ' refusals in a row, last status ' + s.lastRefusal);
      if (s.requests >= s.maxRequests) throw new NetStop('budget', 'the budget of ' + s.maxRequests + ' requests is used up');
      if (Math.max(now(), at) >= s.until) throw new NetStop('budget', 'the time of this run is used up');
      if (at > now()) { await sleep(at - now()); continue; }
      const started = now();
      write({ ...s, requests: s.requests + 1, last: started });
      return started;
    }
  };
  return {
    slot() { const turn = queue.then(next); queue = turn.catch(() => {}); return turn; },
    answered(status, why, started = now()) { const s = read(); if (started < (s.refusedAt || 0)) return; if (!refusal(status)) { if (s.refusals) write({ ...s, refusals: 0, blockedUntil: 0 }); return; } write({ ...s, refusals: s.refusals + 1, lastRefusal: status || why || 'no answer', refusedAt: now(), blockedUntil: now() + BACKOFF_MS * 2 ** s.refusals }); },
    state: read,
  };
}

/**
 * Starts the budget of a run.
 * @param {string} file State file. @param {{minutes: number, requests: number, now?: number}} budget What the run may use.
 * @returns {void}
 */
function startBudget(file, { minutes, requests, now = Date.now() }) { writeFileAtomic(file, JSON.stringify({ requests: 0, maxRequests: requests, until: now + minutes * 60000, last: 0, refusals: 0, blockedUntil: 0 })); }

/**
 * Reads one address; a refusal is tried again behind the common pause until the limiter gives up. Any other status is handed back: 404 is an answer.
 * @param {ReturnType<typeof limiter>} limit Limiter. @param {string} agent User agent of the setting SEC_CONTACT. @param {typeof fetch} [send] Test seam.
 * @returns {function(string, {range?: number[]}): Promise<{status: number, body: Buffer, headers: object}>} The reader.
 */
function reader(limit, agent, send = fetch) {
  return async (url, { range } = {}) => {
    if (!isSec(url)) throw new Error('the contact goes to sec.gov only, not to ' + new URL(url).host);
    for (;;) {
      const started = await limit.slot();
      let status = 0, body = null, headers = {}, why = null;
      try {
        const res = await send(url, { headers: { 'User-Agent': agent, ...(range && { Range: 'bytes=' + range[0] + '-' + range[1] }) }, redirect: 'manual', signal: AbortSignal.timeout(180000) });
        status = res.status; headers = Object.fromEntries(res.headers); body = Buffer.from(await res.arrayBuffer());
      } catch (e) { status = 0; why = kindOf(e); }
      limit.answered(status, why, started);
      if (refusal(status)) continue;
      if (status >= 300 && status < 400) throw new Error('redirect refused, because the contact would go along: ' + url + ' status ' + status);
      if (range && status !== 404 && (status !== 206 || body.length !== range[1] - range[0] + 1)) throw new Error('part of the file not delivered as asked: ' + url + ' status ' + status);
      return { status, body, headers };
    }
  };
}

/** Puts the limiter in front of fetch() and https.get() of this process (see the header). */
function install(file) {
  const limit = limiter(file), send = globalThis.fetch, get = https.get;
  const stop = (e) => { console.error('[official-store-net] ' + e.message); process.exit(e.why === 'budget' ? EXIT_BUDGET : 1); };
  const contact = (process.env.SEC_CONTACT || '').trim();
  /** Whether a request carries the contact; to another host than SEC it ends the process before anything is sent. */
  const carries = (url, headers) => {
    const does = !!contact && JSON.stringify([...new Headers(headers || {})]).includes(JSON.stringify(contact).slice(1, -1));
    if (does && !isSec(url)) stop(new Error('the contact goes to sec.gov only, not to ' + new URL(url).host));
    return does;
  };
  const slot = () => limit.slot().catch((e) => { if (e instanceof NetStop) stop(e); throw e; });
  // The time limit of a script starts before the wait for the slot; after a pause it would end the request unsent, so a new one starts then.
  globalThis.fetch = async (url, init = {}) => { const own = carries(url, init.headers); const asked = Date.now(), started = await slot(), waited = started - asked > 1000 && init.signal; try { const res = await send(url, { ...init, ...(own && { redirect: 'manual' }), ...(waited && { signal: AbortSignal.timeout(180000) }) }); limit.answered(res.status, null, started); return res; } catch (e) { limit.answered(0, kindOf(e), started); throw e; } };
  https.get = (url, options, done) => {
    carries(url, options.headers);   // https.get() follows no redirect
    const front = new EventEmitter();
    let real = null, wait = null, gone = false;
    front.setTimeout = (ms, fn) => { if (real) real.setTimeout(ms, fn); else wait = [ms, fn]; return front; };
    front.destroy = (e) => { gone = true; if (real) real.destroy(e); else if (e) front.emit('error', e); return front; };
    slot().then((started) => {
      if (gone) return;
      real = get(url, options, (res) => { limit.answered(res.statusCode, null, started); done(res); });
      if (wait) real.setTimeout(...wait);
      real.on('error', (e) => { if (!gone) limit.answered(0, kindOf(e), started); front.emit('error', e); });
    }, (e) => front.emit('error', e));
    return front;
  };
}

if (process.env.OFFICIAL_STORE_NET) install(process.env.OFFICIAL_STORE_NET);
module.exports = { NetStop, limiter, startBudget, reader, EXIT_BUDGET };
