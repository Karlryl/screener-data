'use strict';

// M3 sweep 19.12.2026: a changed SEC row format with an unchanged header made both daily-index parsers
// return [] without error; main() then counted the day as indexed and moved the cursor past its filings.
// Guard: Form 4 lines listed but none parsed is an invalid index (recent day: cursor stays, run fails loud).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadDaily } = require('./helpers/form4-daily-harness');

const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures/sec-daily-index', name), 'utf8');
// The 07.12.2026 class of change: same header, Date Filed written with dashes.
const dashed = body => body.replace(/(\s)(2026)(12)(04)(\s)/g, '$1$2-$3-$4$5');
const posted = ['20261201', '20261202', '20261203', '20261204'].map(d => `form.${d}.idx`);

test('both parsers refuse an index whose Form 4 lines no longer parse', () => {
  const { api } = loadDaily();
  for (const [source, parse] of [['form', api.parseDailyForm4Rows], ['company', api.parseDailyCompanyForm4Rows]]) {
    const body = fixture(`${source}.20261204.sample.idx`);
    assert.equal(parse(body).length, 42, source + ' fixture parses as before');
    assert.notEqual(dashed(body), body, source + ' fixture really changed');
    assert.throws(() => parse(dashed(body)), new RegExp(`invalid ${source}\\.idx rows: 42 Form 4 lines listed, 0 parsed`), source);
  }
});

test('an index without any Form 4 line is still a valid empty day', () => {
  const { api } = loadDaily();
  const noForm4 = fixture('form.20261204.sample.idx').split(/\r?\n/).filter(l => !/^4(?:\/A)?\s/.test(l)).join('\n');
  assert.deepEqual(Array.from(api.parseDailyForm4Rows(noForm4)), []);
  const company = fixture('company.20261204.sample.idx').split(/\r?\n/).filter(l => !/\s4(?:\/A)?\s+\d+\s+\d{8}\s+edgar/.test(l)).join('\n');
  assert.deepEqual(Array.from(api.parseDailyCompanyForm4Rows(company)), []);
});

test('main keeps the cursor and fails loud when the recent day index rows no longer parse', async () => {
  for (const source of ['form', 'company']) {
    const body = dashed(fixture(`${source}.20261204.sample.idx`));
    const r = await loadDaily({ now: '2026-12-05T17:00:00Z', cursor: '20261203',
      listed: [...posted], responses: { '20261204': source === 'form' ? 200 : 403 },
      companyResponses: { '20261204': 200 },
      formBodies: source === 'form' ? { '20261204': body } : {},
      companyBodies: source === 'company' ? { '20261204': body } : {},
      watchlistCik: '0001555279' }).run();
    assert.equal(r.exit, 1, source);
    assert.equal(r.cursor, '20261203', source);
    assert.match(r.logs.join('\n'), /0 parsed/, source);
    assert.ok(!r.logs.some(l => /\[20261204\] form-4 rows=0/.test(l)), source + ': no silent empty day');
  }
});
