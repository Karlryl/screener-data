// tests/fetch-failed-network-class.test.js — Standalone-Runner (framework-los).
// Run: node tests/fetch-failed-network-class.test.js
//
// WOFUER: daily-pull run 48287011859 (2026-12-09): undici's `TypeError: fetch failed` (transient
// network error, real error in e.cause) was classified 'mapper-bug' in 16 cases, so finishPull
// returned 1, four shards staged no manifest and the merge reported partial=true (13/17).
// Die Regel classifyThrownError wird AUSGEFUEHRT, nicht nachgebaut. Echte TypeErrors aus dem
// Mapping bleiben mapper-bug (F-DP-006/F-DP-008).
'use strict';
const assert = require('assert');
const { classifyThrownError } = require('../pull-yahoo.js');

let rot = 0;
function check(name, fn) {
  try { fn(); console.log('  ok   ' + name); }
  catch (e) { rot++; console.error('  FAIL ' + name + '\n       ' + (e && e.message)); }
}

check("TypeError('fetch failed') mit cause ECONNRESET ist 'network'", () => {
  const e = new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
  assert.strictEqual(classifyThrownError(e), 'network');
});

check('echte TypeErrors und ReferenceErrors bleiben mapper-bug', () => {
  assert.strictEqual(classifyThrownError(new TypeError("Cannot read properties of undefined (reading 'totalDebt')")), 'mapper-bug');
  assert.strictEqual(classifyThrownError(new TypeError('fetch failed: bad mapper')), 'mapper-bug', 'nur die exakte Meldung zaehlt');
  assert.strictEqual(classifyThrownError(new ReferenceError('x is not defined')), 'mapper-bug');
});

check('andere Fehler fallen durch (null) zu den Meldungs-Klassen', () => {
  assert.strictEqual(classifyThrownError(new Error('fetch failed')), null);
  assert.strictEqual(classifyThrownError(null), null);
});

console.log(rot === 0 ? '\nOK: fetch-failed-network-class' : '\nROT: fetch-failed-network-class (' + rot + ')');
process.exit(rot === 0 ? 0 : 1);
