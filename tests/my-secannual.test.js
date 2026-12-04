// external-data/my-secannual.json (Malaysia, hand-built from audited annual reports, 04.12.2026): shape the dossier
// pilot relies on (fys aligned with every series, MYR, no unregistered `derived` key, a source per year).
// No screener code reads this file, so it cannot move a board number.
// Run: node tests/my-secannual.test.js
'use strict';
const assert = require('node:assert/strict');
const data = require('../external-data/my-secannual.json');

for (const [ticker, r] of Object.entries(data)) {
  assert.match(ticker, /\.KL$/, ticker + ': Bursa Malaysia ticker');
  assert.equal(r.reportingCurrencyOriginal, 'MYR', ticker);
  assert.deepEqual(r.derived, {}, ticker + ': the pilot aborts on an unregistered derivation');
  assert.ok(typeof r.source === 'string' && r.source.length > 0, ticker + ': source');
  assert.equal(r.nfy, r.fys[0], ticker + ': nfy is the newest fiscal year');
  for (const f of ['annualRev', 'annualNetIncome', 'annualOCF']) {
    assert.equal(r[f].length, r.fys.length, ticker + ' ' + f + ' aligned with fys');
    for (const c of r[f]) assert.ok(Number.isInteger(c.value), ticker + ' ' + f + ': integer MYR, no rounding');
  }
  for (const c of r.annualRev) assert.ok(c.value > 0, ticker + ': revenue positive');
  for (const y of r.fys) assert.match(r.sources[y].url, /^https:\/\//, ticker + ' ' + y + ': source URL');
}
// ViTrox FY2025 revenue as printed in AR2025 p. 100 (MYR 843,139 thousand).
assert.equal(data['0097.KL'].annualRev[0].value, 843139000);
console.log('my-secannual: ok');
