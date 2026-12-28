'use strict';
// One-time full pulls for SURVIVAL firms whose runway cannot be proven until the packet carries liquidFunds.
// The list is temporary: no pull before `since`, none after `until`, and a full pull written on or after `since`
// settles a firm for good, with or without the vendor line, so nothing is pulled again every night.
// Switch: an empty `tickers` list turns the pulls off without a warning, and so does a missing file. A listed ticker that is
// no longer in the universe is never asked for.
const path = require('path');
const FILE = path.join(__dirname, '..', 'configs', 'liquid-funds-pull.json');
const REASON = 'liquid-funds-pull';
const MAX_TICKERS = 150;
const NONE = Object.freeze({ since: null, tickers: new Set() });
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const num = x => (x !== null && typeof x === 'object' ? x.value : x);

/**
 * Read the committed list. Fails open: without a usable list the run pulls exactly as before.
 * @param {object} io fs-like reader (existsSync, readFileSync).
 * @param {string} today Run day YYYY-MM-DD (UTC).
 * @param {function(string): void} warn Receives one line when a present list is unusable.
 * @returns {{since: string|null, tickers: Set<string>}} Empty outside the window and for an empty list.
 */
function loadPlan(io, today, warn) {
  try {
    if (!io.existsSync(FILE)) return NONE;
    const { since, until, tickers } = JSON.parse(io.readFileSync(FILE, 'utf8'));
    if (![since, until, today].every(d => DAY.test(d)) || since > until) throw new Error('invalid window');
    if (!Array.isArray(tickers) || tickers.length > MAX_TICKERS || tickers.some(t => typeof t !== 'string' || !t)) throw new Error('invalid ticker list');
    return today < since || today > until ? NONE : { since, tickers: new Set(tickers) };
  } catch (e) {
    warn(`${REASON}: list unusable (${e.message}); ordinary pulls continue`);
    return NONE;
  }
}

/**
 * Whether this firm still needs its one full pull: listed, last full pull before `since`, cash flows out, and the newest
 * balance row with cash has no liquidFunds.
 * @param {string} ticker Watchlist ticker. @param {?object} snapshot Stored packet. @param {object} plan From loadPlan.
 * @returns {boolean} False for an unreadable packet: that one is pulled in full anyway.
 */
function pending(ticker, snapshot, plan) {
  if (!plan.tickers.has(ticker) || !snapshot?.meta) return false;
  const pulled = String(snapshot.meta.fundamentalsAsOf || snapshot.meta.fetchedAt || '').slice(0, 10);
  if (pulled >= plan.since) return false;
  const first = (list, read) => (Array.isArray(list) ? list : []).find(x => Number.isFinite(read(x)));
  const flow = num(first(snapshot.annual?.annualFCF, num)), row = first(snapshot.annual?.annualBalance, r => num(r?.totalCash));
  return flow < 0 && !!row && !Number.isFinite(num(row.liquidFunds));
}

module.exports = { FILE, REASON, MAX_TICKERS, loadPlan, pending };
