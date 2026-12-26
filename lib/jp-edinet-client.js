'use strict';
/**
 * lib/jp-edinet-client.js: requests to the EDINET API version 2 (Financial Services Agency, Japan). W17 Japan, shadow.
 *
 * What the specification (ESE140206, June 2026) demands and this file does:
 *  - The key travels as the request parameter `Subscription-Key` (3-1-1, 3-2-1); no header is documented. It is therefore part of every URL, and
 *    lib/fetch-retry.js prints URLs in its errors. No message leaves this file without `redact`, and no raw error is passed on as a cause.
 *  - An error can arrive with HTTP status 200 (3-3). A list counts only when its own body says "200", names the day that was asked for and holds as many
 *    records as it announces; a document counts only when the Content-Type is the one of a ZIP and the bytes begin like one.
 *  - 429 means "wait long enough" without a number (3-3): long pauses, then QuotaError, and the run stops with its state saved.
 */
const { fetchBuffer } = require('./fetch-retry.js');

const HOST = 'https://api.edinet-fsa.go.jp/api/v2/';
/** Pause between two requests. The agency names no limit, only "not a large amount in a short time". */
const PAUSE_MS = 3000;
const QUOTA_WAITS_MS = [60000, 180000, 420000];
const ERROR_WAITS_MS = [5000, 20000, 60000];
const USER_AGENT = 'screener-data edinet-official (github.com/Karlryl/screener-data)';

/** The key is missing, malformed or refused: no further request makes sense. */
class KeyError extends Error {}
/** The service asked to slow down and still did after the long pauses: stop, continue later. */
class QuotaError extends Error {}
/** This one request failed for good. `status` is the status the service gave, if any. */
class RequestError extends Error {
  constructor(message, status = null) { super(message); this.status = status; }
}

/**
 * Removes the key from a text: as it is, URL-encoded, and whatever stands behind the parameter name.
 * @param {*} text Anything printable. @param {string} [key] The key. @returns {string} The text without it.
 */
function redact(text, key) {
  let out = String(text === undefined || text === null ? '' : text);
  for (const k of key ? [...new Set([key, JSON.stringify(key).slice(1, -1), encodeURIComponent(key), encodeURI(key), new URLSearchParams({ k: key }).toString().slice(2)])] : []) out = out.split(k).join('REDACTED');
  return out.replace(/(Subscription-Key(?:=|%3D))[^&\s"'<>)]*/gi, '$1REDACTED');
}

/**
 * Refuses to let a text with the key pass, for everything that is written to disk.
 * @param {string} text Text about to be written. @param {string} key The key. @returns {string} The same text. @throws {Error} When the key or a keyed URL is in it.
 */
function assertNoKey(text, key) {
  if (redact(text, key) !== text) throw new Error('output refused: it contains the EDINET key or a URL with it');
  return text;
}

/**
 * Reads the key from EDINET_KEY, the only place it is taken from.
 * @param {object} [env] Environment. @returns {string} The key. @throws {KeyError} When it is missing or has blanks.
 */
function keyFrom(env = process.env) {
  const key = String(env.EDINET_KEY || '').trim();
  if (!key) throw new KeyError('EDINET_KEY is not set. Add it as the repository secret EDINET_KEY; nothing was requested.');
  if (!/^[\x21-\x7e]{16,200}$/.test(key)) throw new KeyError('EDINET_KEY does not look like a key (16 to 200 characters without blanks expected); nothing was requested.');
  return key;
}

const jsonOf = (buf) => { try { return JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')); } catch (_) { return null; } };
/** Status inside a body: `metadata.status` as text, or `StatusCode` as a number for 401 and 429 (3-3). @param {*} j Parsed body. @returns {number|null} */
const statusIn = (j) => { const s = Number(j?.StatusCode ?? j?.metadata?.status); return Number.isInteger(s) ? s : null; };

/**
 * A client. @param {{key: string, fetch?: Function, sleep?: Function, log?: Function, pauseMs?: number}} o Key, and seams for the tests.
 * @returns {{list: Function, document: Function}} list(day) -> {processDateTime, results}; document(docID) -> Buffer of the CSV ZIP (type 5).
 */
function createClient({ key, fetch = fetchBuffer, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {}, pauseMs = PAUSE_MS }) {
  const clean = (e) => redact(e && e.message ? e.message : e, key);

  // One request with its waits. check(answer) returns the result or throws a RequestError with the status it found in the body.
  async function ask(what, path, params, check) {
    const url = HOST + path + '?' + Object.entries({ ...params, 'Subscription-Key': key }).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
    let quota = 0, errors = 0;
    for (;;) {
      let failure;
      try {
        const a = await fetch(url, { versuche: 1, pauseMs, headers: { 'User-Agent': USER_AGENT } });
        return check(a);
      } catch (e) {
        const text = clean(e), http = /\bHTTP (\d{3})\b/.exec(text);
        failure = { text, status: e instanceof RequestError ? e.status : http ? Number(http[1]) : null, ours: e instanceof RequestError };
      }
      const { text, status } = failure;
      if (status === 401 || status === 403) throw new KeyError(what + ': the service refuses the key (status ' + status + ')');
      if (status === 429) {
        if (quota >= QUOTA_WAITS_MS.length) throw new QuotaError(what + ': still "too many requests" after ' + quota + ' long pauses');
        log(what + ': too many requests, waiting ' + QUOTA_WAITS_MS[quota] / 1000 + ' s');
        await sleep(QUOTA_WAITS_MS[quota++]);
        continue;
      }
      const final = status !== null && status >= 400 && status < 500;
      if (final || errors >= ERROR_WAITS_MS.length) throw new RequestError(what + ': ' + text, status);
      await sleep(ERROR_WAITS_MS[errors++]);
    }
  }

  return {
    /** @param {string} day YYYY-MM-DD, Japanese time. @returns {Promise<{processDateTime: string, results: object[]}>} The complete list of that day. */
    list: (day) => ask('list ' + day, 'documents.json', { date: day, type: '2' }, (a) => {
      const j = jsonOf(a.body), status = statusIn(j);
      if (!j) throw new RequestError('the answer is no JSON (' + a.body.length + ' bytes)');
      if (status !== 200) throw new RequestError('status ' + status + ' in the body', status);
      if (j.metadata.parameter?.date !== day || String(j.metadata.parameter?.type) !== '2') throw new RequestError('the answer is for another day or type');
      if (!Array.isArray(j.results) || j.metadata.resultset?.count !== j.results.length) throw new RequestError('the list announces ' + j.metadata.resultset?.count + ' records and holds ' + j.results?.length);
      return { processDateTime: j.metadata.processDateTime, results: j.results };
    }),
    /** @param {string} docID Document number. @returns {Promise<Buffer>} ZIP with the report as CSV. */
    document: (docID) => {
      if (!/^[A-Z0-9]{8}$/.test(docID)) throw new RequestError('not a document number');
      return ask('document ' + docID, 'documents/' + docID, { type: '5' }, (a) => {
        const type = String(a.headers?.['content-type'] || '');
        if (/json/i.test(type)) { const status = statusIn(jsonOf(a.body)); throw new RequestError('status ' + status + ' in the body', status); }
        if (/pdf/i.test(type)) throw new RequestError('a PDF instead of the CSV: the document is hidden', 404); // 3-1-7: a hidden document answers with a notice
        if (!/octet-stream|zip/i.test(type) || a.body.length < 22 || a.body.readUInt32LE(0) !== 0x04034b50) throw new RequestError('no ZIP (' + redact(type, key).slice(0, 40) + ', ' + a.body.length + ' bytes)');
        return a.body;
      });
    },
  };
}

module.exports = { createClient, redact, assertNoKey, keyFrom, KeyError, QuotaError, RequestError, PAUSE_MS, QUOTA_WAITS_MS, ERROR_WAITS_MS };
