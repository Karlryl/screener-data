// tests/fetch-failed-network-class.test.js - standalone runner (no framework).
// Run: node tests/fetch-failed-network-class.test.js
//
// WHY: daily-pull run 48287011859 (2026-12-09): undici's `TypeError: fetch failed` (transient
// network error, real error in e.cause) was classified 'mapper-bug' 16 times, so finishPull
// returned 1, four shards staged no manifest and the merge reported partial=true (13/17).
// undici also throws `TypeError: terminated` (cause UND_ERR_SOCKET) when the socket closes mid-body.
// The rule classifyThrownError is EXECUTED here, not re-implemented. Mapping TypeErrors
// (no cause) stay mapper-bug (F-DP-006/F-DP-008).
'use strict';
const assert = require('assert');
const { classifyThrownError } = require('../pull-yahoo.js');

let red = 0;
function check(name, fn) {
  try { fn(); console.log('  ok   ' + name); }
  catch (e) { red++; console.error('  FAIL ' + name + '\n       ' + (e && e.message)); }
}

check("TypeError('fetch failed') with cause ECONNRESET is 'network'", () => {
  const e = new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
  assert.strictEqual(classifyThrownError(e), 'network');
});

check("TypeError('terminated') with cause UND_ERR_SOCKET is 'network'", () => {
  const e = new TypeError('terminated', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) });
  assert.strictEqual(classifyThrownError(e), 'network');
});

check('real mapping TypeErrors and ReferenceErrors stay mapper-bug', () => {
  assert.strictEqual(classifyThrownError(new TypeError("Cannot read properties of undefined (reading 'totalDebt')")), 'mapper-bug');
  assert.strictEqual(classifyThrownError(new TypeError('fetch failed: bad mapper', { cause: { code: 'X' } })), 'mapper-bug', 'only the exact message counts');
  assert.strictEqual(classifyThrownError(new ReferenceError('x is not defined')), 'mapper-bug');
});

check("the same messages WITHOUT a cause stay mapper-bug (mapping code never sets a cause)", () => {
  assert.strictEqual(classifyThrownError(new TypeError('fetch failed')), 'mapper-bug');
  assert.strictEqual(classifyThrownError(new TypeError('terminated')), 'mapper-bug');
});

check('other errors fall through (null) to the message-regex classes', () => {
  assert.strictEqual(classifyThrownError(new Error('fetch failed', { cause: { code: 'ECONNRESET' } })), null);
  assert.strictEqual(classifyThrownError(null), null);
});

console.log(red === 0 ? '\nOK: fetch-failed-network-class' : '\nRED: fetch-failed-network-class (' + red + ')');
process.exit(red === 0 ? 0 : 1);
