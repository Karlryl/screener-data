'use strict';
// 02.01.2027: the report dates come in batches of 200 symbols; Yahoo's estimate mark is stored per date; the step turns red
// when fewer than 80 % of the stocks with a known date got an answer TODAY. `quote` is injected, no network, files in a temp dir.
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test } = require('node:test');
const { main, resolveEntry, quoteDate } = require('../pull-earnings-dates.js');

const NOW = Date.parse('2027-01-02T09:30:00Z'), TODAY = '2027-01-02';
const at = day => new Date(day + 'T21:00:00Z');
const row = (symbol, day, estimate) => ({ symbol, ...(day ? { earningsTimestampStart: at(day) } : {}),
  ...(estimate === undefined ? {} : { isEarningsDateEstimate: estimate }) });

/** One run of main() on a temp folder; returns the stored calendar, the exit code, the requests and the log lines. */
async function run({ tickers, calendar, quote, now = () => NOW }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'earnings-batch-'));
  const file = path.join(dir, 'earnings-calendar.json'), watchlistPath = path.join(dir, 'watchlist.json');
  fs.writeFileSync(watchlistPath, JSON.stringify({ stocks: tickers.map(t => (typeof t === 'string' ? { ticker: t, yahoo_symbol: t } : t)) }));
  if (calendar) fs.writeFileSync(file, JSON.stringify(calendar));
  const log = [], requests = [], waits = [], before = process.exitCode;
  const original = { log: console.log, warn: console.warn, error: console.error };
  for (const k of Object.keys(original)) console[k] = m => log.push(String(m));
  process.exitCode = 0;
  try {
    await main({ watchlistPath, calendarPath: file, now, sleep: async ms => { waits.push(ms); },
      quote: async batch => { requests.push(batch); return quote(batch, requests.length); } });
    return { code: process.exitCode, out: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null, requests, waits, log: log.join('\n') };
  } finally {
    Object.assign(console, original);
    process.exitCode = before;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the estimate mark is stored as Yahoo sends it, and left out when Yahoo sends none', async () => {
  const r = await run({ tickers: ['EST', 'FIX', 'NONE', 'ODD'],
    quote: () => [row('EST', '2027-01-28', true), row('FIX', '2027-01-27', false), row('NONE', '2027-01-26'), row('ODD', '2027-01-25', 'true')] });
  assert.deepEqual(r.out, {
    EST: { date: '2027-01-28', pulledAt: TODAY, estimate: true },
    FIX: { date: '2027-01-27', pulledAt: TODAY, estimate: false },
    NONE: { date: '2027-01-26', pulledAt: TODAY },
    ODD: { date: '2027-01-25', pulledAt: TODAY },
  });
  assert.equal(r.code, 0);
});

test('a last report from the past is no coming date: the old entry stays as it is, without one there is no entry', async () => {
  const old = { date: '2027-02-10', pulledAt: '2026-12-20', estimate: true };
  const r = await run({ tickers: ['A', 'B', 'C'], calendar: { A: old },
    quote: () => [row('A', '2021-05-04', false), row('B', '2025-11-04', false), row('C', '2027-02-01', true)] });
  assert.deepEqual(r.out.A, old);
  assert.equal('B' in r.out, false);
  assert.equal(quoteDate(row('X', '2026-12-30'), TODAY, 3), '2026-12-30', 'within the grace window the report just happened');
  assert.equal(quoteDate(row('X', '2026-12-29'), TODAY, 3), null);
});

test('quoteDate reads a Date or epoch seconds and nothing else', () => {
  const seconds = at('2027-01-28').getTime() / 1000;
  assert.equal(quoteDate({ earningsTimestampStart: seconds }, TODAY, 3), '2027-01-28');
  for (const bad of [undefined, null, 0, NaN, '2027-01-28', new Date(NaN), {}]) assert.equal(quoteDate({ earningsTimestampStart: bad }, TODAY, 3), null);
  assert.equal(quoteDate(undefined, TODAY, 3), null);
});

test('a date that just passed stays for the grace days and keeps its own mark, not the mark of the next date', () => {
  const next = '2027-04-01';
  assert.deepEqual(resolveEntry({ date: '2027-01-01', estimate: false }, next, TODAY, 3, true), { date: '2027-01-01', pulledAt: TODAY, estimate: false });
  assert.deepEqual(resolveEntry({ date: '2027-01-01' }, next, TODAY, 3, true), { date: '2027-01-01', pulledAt: TODAY });
  assert.deepEqual(resolveEntry({ date: '2026-12-20', estimate: false }, next, TODAY, 3, true), { date: next, pulledAt: TODAY, estimate: true });
});

test('a symbol missing in the answer carries its entry unchanged', async () => {
  const gone = { date: '2027-02-10', pulledAt: '2026-12-20' };
  const tickers = ['GONE', 'A', 'B', 'C', 'D', 'E'];
  const r = await run({ tickers, calendar: { GONE: gone }, quote: b => b.filter(s => s !== 'GONE').map(s => row(s, '2027-02-01', true)) });
  assert.deepEqual(r.out.GONE, gone);
  assert.equal(Object.keys(r.out).length, 6);
});

test('rows are matched by yahoo_symbol, never by position', async () => {
  const r = await run({ tickers: [{ ticker: 'A', yahoo_symbol: 'A.X' }, { ticker: 'B', yahoo_symbol: 'B.X' }],
    quote: () => [row('B.X', '2027-02-02', false), null, row('A.X', '2027-02-01', true)] });
  assert.equal(r.out.A.date, '2027-02-01');
  assert.equal(r.out.B.date, '2027-02-02');
});

const many = n => Array.from({ length: n }, (_, i) => 'S' + i);
const calendarOf = (tickers, pulledAt = '2027-01-01') => Object.fromEntries(tickers.map(t => [t, { date: '2027-02-10', pulledAt }]));

test('a failed batch is asked once more, its status code is logged, and the other batches are stored', async () => {
  const tickers = many(1200), calendar = calendarOf(tickers);
  const r = await run({ tickers, calendar, quote: batch => {
    if (batch[0] === 'S200') throw Object.assign(new Error('Too Many Requests'), { code: 429 });
    return batch.map(s => row(s, '2027-02-11', false));
  } });
  assert.equal(r.requests.filter(b => b[0] === 'S200').length, 2);
  assert.equal(r.requests.length, 7);
  assert.match(r.log, /429/);
  assert.deepEqual(r.out.S200, calendar.S200);
  assert.deepEqual(r.out.S400, { date: '2027-02-11', pulledAt: TODAY, estimate: false });
  assert.equal(r.code, 0, '1,000 of 1,200 answered is above 80 %');
});

test('a batch that works on the second try counts as answered', async () => {
  const r = await run({ tickers: many(200), calendar: calendarOf(many(200)), quote: (batch, n) => {
    if (n === 1) throw new Error('fetch failed');
    return batch.map(s => row(s, '2027-02-11', true));
  } });
  assert.equal(r.code, 0);
  assert.equal(r.out.S0.date, '2027-02-11');
});

test('1,500 of 10,000 answered: stored AND exit 1', async () => {
  const tickers = many(10000), calendar = calendarOf(tickers);
  const r = await run({ tickers, calendar, quote: batch => batch.filter(s => Number(s.slice(1)) < 1500).map(s => row(s, '2027-02-11', true)) });
  assert.equal(r.code, 1);
  assert.match(r.log, /::error::.*1500 von 10000/);
  assert.equal(r.out.S0.date, '2027-02-11');
  assert.deepEqual(r.out.S9999, calendar.S9999);
  assert.equal(Object.keys(r.out).length, 10000);
});

test('the limit is 80 % of the stocks with a fresh entry; stocks without one do not count', async () => {
  const tickers = many(1000), calendar = calendarOf(tickers.slice(0, 100));
  const answer = upTo => batch => batch.filter(s => Number(s.slice(1)) < upTo).map(s => row(s, '2027-02-11', true));
  assert.equal((await run({ tickers, calendar, quote: answer(80) })).code, 0);
  assert.equal((await run({ tickers, calendar, quote: answer(79) })).code, 1);
  assert.equal((await run({ tickers: many(100), quote: answer(79) })).code, 1, 'first run: all stocks are the base');
});

test('every stock answered but none with a date (renamed field) is red, and no old date is lost', async () => {
  const tickers = many(50), calendar = calendarOf(tickers);
  const r = await run({ tickers, calendar, quote: batch => batch.map(s => row(s)) });
  assert.equal(r.code, 1);
  assert.deepEqual(r.out, calendar);
});

test('the whole universe of 17,363 symbols needs at most 90 requests', async () => {
  const r = await run({ tickers: many(17363), quote: batch => batch.map(s => row(s, '2027-02-11', true)) });
  assert.ok(r.requests.length <= 90, r.requests.length + ' requests');
  assert.ok(r.requests.every(b => b.length <= 200));
  assert.equal(new Set(r.requests.flat()).size, 17363);
  assert.equal(r.code, 0);
});

test('a slow Yahoo ends the asking before the 20-minute step limit, and what came is stored', async () => {
  let clock = NOW;
  const tickers = many(4000);
  const r = await run({ tickers, calendar: calendarOf(tickers), now: () => clock,
    quote: batch => { clock += 60000; return batch.map(s => row(s, '2027-02-11', true)); } });
  assert.ok(r.requests.length < 20 && clock - NOW <= 14 * 60000);
  assert.equal(r.code, 1);
  assert.equal(r.out.S0.date, '2027-02-11');
  assert.equal(r.out.S3999.date, '2027-02-10');
});
