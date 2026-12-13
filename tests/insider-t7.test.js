'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { insiderWirksamAm } = require('../lib/insider-t7.js');

test('T7 uses filings only from the next trading day', () => {
  assert.equal(insiderWirksamAm('2026-12-07', '20261207'), false);
  assert.equal(insiderWirksamAm('20261207', '2026-12-08'), true);
  assert.equal(insiderWirksamAm('20261207', '20261206'), false);
  assert.throws(() => insiderWirksamAm('2026-02-29', '20260301'), /date|YYYY/i);
});

test('T7 rejects malformed and impossible dates', () => {
  for (const bad of ['2026-2-07', '20260230', '20261301', '', null, 20261207]) {
    assert.throws(() => insiderWirksamAm(bad, '20261208'), /date|YYYY/i);
    assert.throws(() => insiderWirksamAm('20261207', bad), /date|YYYY/i);
  }
});
