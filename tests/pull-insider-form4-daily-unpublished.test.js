'use strict';

// SEC answers a daily index that is not posted yet with HTTP 403 (reproduced 08.12.2026:
// form.20261207.idx 403, QTR4 listing only 1201-1204). The quarter listing separates
// "not published yet" (skip, no error, retry next run) from a real block (error).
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
  assert.match(r.logs.join('\n'), /20261207.*not in the SEC quarter listing yet/);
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
  for (const status of [403, 500]) {
    const r = await loadDaily({ ...base, listed: status, responses: { '20261207': 403 } }).run();
    assert.deepEqual(r.indexDates, ['20261207'], 'status ' + status);
    assert.equal(r.exit, 1, 'status ' + status);
    assert.equal(r.cursor, '20261204');
    assert.match(r.logs.join('\n'), /listing 2026-Q4 unavailable/);
  }
  const ok = await loadDaily({ ...base, listed: 403 }).run();
  assert.equal(ok.exit, 0, 'a failed listing alone is no error when the index itself loads');
  assert.equal(ok.cursor, '20261207');
});

test('an unlisted day older than the grace period keeps the old fetch-and-error path', async () => {
  const r = await loadDaily({ ...base, now: '2026-12-11T00:00:00.001Z', env: { DATE: '20261207' },
    listed: POSTED, responses: { '20261207': 403 } }).run();
  assert.deepEqual(r.indexDates, ['20261207']);
  assert.equal(r.requests.filter(u => LISTING.test(u)).length, 0);
  assert.equal(r.exit, 1);
});
