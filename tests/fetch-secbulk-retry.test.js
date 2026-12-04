'use strict';
// Offline retry tests for one SEC bulk range block. Run: node tests/fetch-secbulk-retry.test.js
const assert = require('node:assert/strict');
const { holeMitWiederholung } = require('../scripts/fetch-secbulk.js');

const err = (m) => new Error(m);
// Fake fetch: plays the scripted outcomes in order; an Error rejects, a Buffer resolves.
function fake(script) {
  const f = async () => { f.calls++; const x = script[Math.min(f.calls - 1, script.length - 1)]; if (x instanceof Error) throw x; return x; };
  f.calls = 0;
  return f;
}
const waits = [];
const opt = (o = {}) => ({ basisMs: 10, schlaf: async (ms) => { waits.push(ms); }, ...o });
const OK = Buffer.from('ok');

(async () => {
  let f = fake([err('HTTP 503'), OK]);
  assert.equal(await holeMitWiederholung('u', [0, 1], opt(), f), OK, 'one 503 then success keeps the block');
  assert.equal(f.calls, 2);
  assert.deepEqual(waits.splice(0), [10]);

  f = fake([err('HTTP 503')]);
  await assert.rejects(holeMitWiederholung('u', [0, 1], opt(), f), /HTTP 503/, 'three 503 -> lost');
  assert.equal(f.calls, 3);
  assert.deepEqual(waits.splice(0), [10, 20], 'exponential backoff');

  f = fake([err('HTTP 429'), err('Zeitueberschreitung'), OK]);
  assert.equal(await holeMitWiederholung('u', [0, 1], opt(), f), OK, '429 and timeout are retried');

  f = fake([err('HTTP 404'), OK]);
  await assert.rejects(holeMitWiederholung('u', [0, 1], opt(), f), /HTTP 404/);
  assert.equal(f.calls, 1, '4xx other than 429 is not retried');

  // break-once: with a single attempt (the old behaviour) the first case must fail.
  f = fake([err('HTTP 503'), OK]);
  await assert.rejects(holeMitWiederholung('u', [0, 1], opt({ versuche: 1 }), f), /HTTP 503/, 'break-once: no retry loses the block');
  console.log('fetch-secbulk-retry: 5 checks ok');
})().catch((e) => { console.error(e); process.exit(1); });
