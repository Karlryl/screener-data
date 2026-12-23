'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { advanceEntry: advance } = require('../scripts/update-ath-state.js');
// Every fixture bar is a finished session of a freshly fetched series.
// The two anchor days prove the price basis.
const OLD = [{ date: '2026-08-26', close: 70 }, { date: '2026-08-27', close: 75 }];
const advanceEntry = (entry, bars) => advance({ ...entry, anchors: { '2026-08-26': 70, '2026-08-27': 75 } }, [...OLD, ...bars], { runDay: '2026-09-02', from: '2026-08-26' });

const entry = {
  ath: 100,
  athDate: '2025-01-02',
  needsReseed: false,
};
const validBars = [
  { date: '2026-08-30', close: 90 },
  { date: '2026-08-31', close: 120 },
];

test('positive bars advance ATH state normally', () => {
  const result = advanceEntry(entry, validBars);

  assert.equal(result.ath, 120);
  assert.equal(result.lastClose, 120);
  assert.equal(result.lastDate, '2026-08-31');
});

test('later zero and negative closes are ignored', () => {
  for (const close of [0, -5]) {
    const result = advanceEntry(entry, [
      ...validBars,
      { date: '2026-09-01', close },
    ]);

    assert.equal(result.ath, 120);
    assert.equal(result.lastClose, 120);
    assert.equal(result.lastDate, '2026-08-31');
  }
});
