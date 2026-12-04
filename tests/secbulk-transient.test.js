#!/usr/bin/env node
/** Standalone test: scripts/fetch-secbulk.js istTransient classifies socket/DNS error codes (offline). */
const { istTransient } = require('../scripts/fetch-secbulk.js');
const err = (code, message = 'x') => Object.assign(new Error(message), code === undefined ? {} : { code });
let fail = 0;
const check = (name, got, want) => { if (got !== want) { fail++; console.error(`FAIL ${name}: got ${got}, want ${want}`); } };

for (const c of ['EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNREFUSED']) check(c, istTransient(err(c)), true);
for (const c of ['ERR_INVALID_URL', 'ERR_BAD_REQUEST', '404', 404, 'HTTP_404', 'eai_again', undefined, '', null]) check(`code ${String(c)}`, istTransient(err(c)), false);
check('HTTP 404', istTransient(err(undefined, 'HTTP 404')), false);
check('HTTP 503', istTransient(err(undefined, 'HTTP 503')), true);
check('null error', istTransient(null), false);

if (fail) { console.error(`${fail} failed`); process.exit(1); }
console.log('secbulk-transient: all passed');
