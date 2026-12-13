'use strict';

// The 07.12.2026 index was published as company.idx, while form.idx returned 403.
// These fixtures cover a genuinely unpublished day with neither index in the listing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadDaily } = require('./helpers/form4-daily-harness');

const POSTED = ['20261201', '20261202', '20261203', '20261204'];
const LISTING = /\/daily-index\/2026\/QTR4\/$/;
const base = { now: '2026-12-08T07:00:00Z', cursor: '20261204' };

test('unlisted recent day is skipped without error and not marked done (the 08.12. run)', async () => {
  const r = await loadDaily({ ...base, listed: POSTED, responses: { '20261207': 403 } }).run();
  assert.equal(r.exit, 0, 'an unpublished index must not turn the job red');
  assert.equal(r.cursor, '20261204', 'the unpublished day must not advance the cursor');
  assert.deepEqual(r.indexDates, [], 'the unlisted index is not requested');
  assert.equal(r.requests.filter(u => LISTING.test(u)).length, 1);
  assert.match(r.logs.join('\n'), /20261207.*neither form nor company index is in the SEC quarter listing yet/);
  assert.ok(!r.logs.some(l => /index fetch ERROR|TOTAL FAILURE/.test(l)));
});

test('the listing is read once per quarter and every unlisted day stays open', async () => {
  const r = await loadDaily({ ...base, now: '2026-12-09T07:00:00Z', listed: POSTED }).run();
  assert.equal(r.exit, 0);
  assert.equal(r.cursor, '20261204');
  assert.equal(r.requests.filter(u => LISTING.test(u)).length, 1);
});

test('a later run picks the day up once it is listed', async () => {
  const r = await loadDaily({ ...base, now: '2026-12-09T07:00:00Z', listed: [...POSTED, '20261207'] }).run();
  assert.deepEqual(r.indexDates, ['20261207']);
  assert.equal(r.cursor, '20261207');
  assert.equal(r.exit, 0);
});

test('a listed day that still answers 403 stays an error (total failure when nothing fetched)', async () => {
  const r = await loadDaily({ ...base, listed: [...POSTED, '20261207'], responses: { '20261207': 403 } }).run();
  assert.equal(r.exit, 1);
  assert.equal(r.cursor, '20261204');
  assert.match(r.logs.join('\n'), /index fetch ERROR: HTTP 403/);
  assert.match(r.logs.join('\n'), /TOTAL FAILURE/);
});

test('listing failure keeps the old behaviour: index fetched, 403 is a total failure', async () => {
  // 403/404 ask the year listing, which lists QTR4/ by default -> the quarter exists -> loud.
  for (const status of [403, 404, 500]) {
    const r = await loadDaily({ ...base, listed: status, responses: { '20261207': 403 } }).run();
    assert.deepEqual(r.indexDates, ['20261207', '20261207'], 'both source attempts, status ' + status);
    assert.equal(r.exit, 1, 'status ' + status);
    assert.equal(r.cursor, '20261204');
    assert.match(r.logs.join('\n'), new RegExp('listing /2026/QTR4/ unavailable \\(.*' + status));
  }
  const ok = await loadDaily({ ...base, listed: 403 }).run();
  assert.equal(ok.exit, 0, 'a failed listing alone is no error when the index itself loads');
  assert.equal(ok.cursor, '20261207');
});

test('a skipped day blocks the cursor although a later listed day is fetched', async () => {
  // Guards the `cursorContiguous = false` in the skip branch: without it the cursor jumps
  // to 20261208 and 20261207 is never fetched again.
  const r = await loadDaily({ ...base, now: '2026-12-09T23:00:00Z', listed: [...POSTED, '20261208'] }).run();
  assert.deepEqual(r.indexDates, ['20261208'], 'the later listed day is still fetched');
  assert.equal(r.cursor, '20261204', 'the cursor must not pass the unpublished 20261207');
  assert.equal(r.exit, 0);
});

test('a 200 body that is not the real directory listing counts as no listing (loud)', async () => {
  for (const body of ['', '<html><title>Request Rate Threshold Exceeded</title></html>',
    '<title>Directory listing of daily-index/2026/</title>']) {
    const r = await loadDaily({ ...base, listed: body, responses: { '20261207': 403 } }).run();
    assert.deepEqual(r.indexDates, ['20261207', '20261207'], JSON.stringify(body));
    assert.equal(r.exit, 1, JSON.stringify(body));
    assert.match(r.logs.join('\n'), /listing \/2026\/QTR4\/ is not a valid directory listing/);
  }
});

test('quarter start: a missing QTRn folder means nothing of that quarter is published (05.01.2027)', async () => {
  const q1 = { now: '2027-01-05T07:00:00Z', cursor: '20261231', responses: { '20270104': 403 } };
  // In January the year folder is missing too: the root listing decides.
  for (const listings of [
    { '2027/QTR1/': 403, '2027/': 404, '': ['2025/', '2026/'] },
    { '2027/QTR1/': 404, '2027/': ['QTR4/'] },
  ]) {
    const r = await loadDaily({ ...q1, listings }).run();
    assert.equal(r.exit, 0, JSON.stringify(listings));
    assert.deepEqual(r.indexDates, [], 'the index of a quarter that does not exist yet is not requested');
    assert.equal(r.cursor, '20270101', 'holiday 01.01. advances, 04.01. stays open');
    assert.match(r.logs.join('\n'), /has no (2027\/|QTR1\/) yet/);
  }
  // The parent lists the folder, fails, or is no valid listing: old loud behaviour.
  for (const listings of [
    { '2027/QTR1/': 403 },
    { '2027/QTR1/': 403, '2027/': 404, '': 500 },
    { '2027/QTR1/': 403, '2027/': 404, '': '<html>blocked</html>' },
    { '2027/QTR1/': 403, '2027/': 500 },
  ]) {
    const r = await loadDaily({ ...q1, listings }).run();
    assert.equal(r.exit, 1, JSON.stringify(listings));
    assert.deepEqual(r.indexDates, ['20270104', '20270104'], JSON.stringify(listings));
  }
  // Q2-Q4 never consult the root.
  const q4 = await loadDaily({ ...base, listings: { '2026/QTR4/': 404, '2026/': ['QTR1/', 'QTR2/', 'QTR3/'] } }).run();
  assert.equal(q4.exit, 0);
  assert.equal(q4.cursor, '20261204');
  assert.ok(!q4.requests.some(u => /daily-index\/$/.test(u)));
});

test('an unlisted day older than grace is recorded as a gap and advances the cursor', async () => {
  const r = await loadDaily({ ...base, now: '2026-12-11T00:00:00.001Z', env: { DATE: '20261207' },
    listed: POSTED, responses: { '20261207': 403 } }).run();
  assert.deepEqual(r.indexDates, [], 'a valid listing proves neither source exists');
  assert.equal(r.requests.filter(u => LISTING.test(u)).length, 1);
  assert.equal(r.cursor, '20261207');
  assert.deepEqual(r.writes.at(-1).indexGaps.map(g => g.date), ['20261207']);
  assert.equal(r.exit, 1, 'a pure open-gap run with no indexed day is red');
});
