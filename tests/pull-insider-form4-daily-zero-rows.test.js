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
    assert.throws(() => parse(dashed(body)), new RegExp(`invalid ${source}\\.idx rows: \\d+ of \\d+ rows do not end in CIK, date and path`), source);
  }
});

// Review round 1 of PR #210 (Codex, reproduced): a shifted Form Type column and a single unparsed row
// still passed silently. Both must make the index invalid now.
const shiftForm = body => body.split(/\r?\n/).map(l => (/^4(?:\/A)?\s/.test(l) ? ' ' + l : l)).join('\n');
const shiftCompany = (body, formAt) => body.split(/\r?\n/).map(l =>
  (['4', '4/A'].includes(l.slice(formAt, formAt + 12).trim()) ? l.slice(0, formAt) + ' '.repeat(20) + l.slice(formAt) : l)).join('\n');
const dashOneRow = body => { let done = false; return body.split(/\r?\n/).map(l => {
  if (done || !/edgar\/data\//.test(l) || !/(^|\s)4(?:\/A)?\s/.test(l)) return l;
  done = true; return l.replace(/(\s)(2026)(12)(04)(\s)/, '$1$2-$3-$4$5');
}).join('\n'); };

// Review round 2 of #210: rows shifted AND cut off (no path left), and company rows whose CIK column and path
// disagree on every line.
const shortForm = (body, only) => { let n = 0; return body.split(/\r?\n/).map(l => {
  if (!/^4(?:\/A)?\s/.test(l) || (only && n++ > 0)) return l; return ' ' + l.slice(0, 40); }).join('\n'); };
const shortCompany = (body, formAt) => body.split(/\r?\n/).map(l =>
  (['4', '4/A'].includes(l.slice(formAt, formAt + 12).trim()) ? l.slice(0, formAt) + ' '.repeat(20) + l.slice(formAt, formAt + 12).trim() : l)).join('\n');
const mismatchCik = body => body.replace(/edgar\/data\/(\d+)\//g, (_, cik) => 'edgar/data/' + (Number(cik) + 1) + '/');

test('rows shifted and cut off, or skipped on every line, make the index invalid', () => {
  const { api } = loadDaily();
  const form = fixture('form.20261204.sample.idx'), company = fixture('company.20261204.sample.idx');
  const formAt = company.split(/\r?\n/).find(l => /^Company Name\s+Form Type\s+CIK\s*$/.test(l)).indexOf('Form Type');
  assert.throws(() => api.parseDailyForm4Rows(shortForm(form)), /42 of \d+ rows do not end in CIK, date and path/);
  assert.throws(() => api.parseDailyForm4Rows(shortForm(form, true)), /1 of \d+ rows do not end in CIK, date and path/);
  assert.throws(() => api.parseDailyCompanyForm4Rows(shortCompany(company, formAt)), /42 of \d+ rows do not end in CIK, date and path/);
  assert.throws(() => api.parseDailyCompanyForm4Rows(mismatchCik(company)), /42 Form 4 lines listed, 0 parsed, 42 skipped/);
  // A single disagreeing CIK/path pair stays a deliberate skip, as before.
  let once = false;
  const oneMismatch = company.split(/\r?\n/).map(l => (!once && /\s4\s+\d+\s+\d{8}\s+edgar/.test(l) ? (once = true, mismatchCik(l)) : l)).join('\n');
  const h = loadDaily();
  assert.equal(h.api.parseDailyCompanyForm4Rows(oneMismatch).length, 41);
  assert.equal(h.logs.filter(m => /::warning::company\.idx Form 4 row skipped: CIK column/.test(m)).length, 1, 'a skipped row is never silent');
});

test('a digit in the company name column is not a Form 4 line (review round 3)', () => {
  const { api } = loadDaily();
  const company = fixture('company.20261204.sample.idx');
  const lines = company.split(/\r?\n/);
  const header = lines.find(l => /^Company Name\s+Form Type\s+CIK\s*$/.test(l));
  const formAt = header.indexOf('Form Type'), cikAt = header.indexOf('CIK', formAt + 1);
  const row = ('ACME  4  2026').padEnd(formAt) + '10-K'.padEnd(cikAt - formAt) + '1234567     20261204    edgar/data/1234567/0001234567-26-000001.txt';
  const at = lines.findIndex(l => /^-+\s*$/.test(l));
  const body = [...lines.slice(0, at + 1), row].join('\n');
  assert.deepEqual(Array.from(api.parseDailyCompanyForm4Rows(body)), []);
});

// Review round 4 of #210: a lone 4 in the company name may not hide the shifted, cut-off Form Type behind it.
const named4 = (body, formAt, only) => { let n = 0; return body.split(/\r?\n/).map(l => {
  if (!['4', '4/A'].includes(l.slice(formAt, formAt + 12).trim()) || (only && n++ > 0)) return l;
  return 'ACME  4  2026'.padEnd(formAt) + ' '.repeat(20) + l.slice(formAt, formAt + 12).trim(); }).join('\n'); };

test('a 4 in the company name does not hide a shifted, cut-off Form 4 row (review round 4)', async () => {
  const { api } = loadDaily();
  const company = fixture('company.20261204.sample.idx');
  const formAt = company.split(/\r?\n/).find(l => /^Company Name\s+Form Type\s+CIK\s*$/.test(l)).indexOf('Form Type');
  assert.throws(() => api.parseDailyCompanyForm4Rows(named4(company, formAt)), /42 of \d+ rows do not end in CIK, date and path/);
  assert.throws(() => api.parseDailyCompanyForm4Rows(named4(company, formAt, true)), /1 of \d+ rows do not end in CIK, date and path/);
  const r = await loadDaily({ now: '2026-12-05T17:00:00Z', cursor: '20261203', listed: [...posted],
    responses: { '20261204': 403 }, companyResponses: { '20261204': 200 }, formBodies: {},
    companyBodies: { '20261204': named4(company, formAt) }, watchlistCik: '0001555279' }).run();
  assert.deepEqual([r.exit, r.cursor], [1, '20261203'], 'the day is not stored as a valid empty day');
});

test('a shifted Form Type column or one unparsed Form 4 row makes the index invalid', () => {
  const { api } = loadDaily();
  const form = fixture('form.20261204.sample.idx'), company = fixture('company.20261204.sample.idx');
  const formAt = company.split(/\r?\n/).find(l => /^Company Name\s+Form Type\s+CIK\s*$/.test(l)).indexOf('Form Type');
  assert.notEqual(shiftForm(form), form);
  assert.notEqual(shiftCompany(company, formAt), company);
  assert.throws(() => api.parseDailyForm4Rows(shiftForm(form)), /invalid form\.idx rows: \d+ of \d+ rows do not end/);
  assert.throws(() => api.parseDailyCompanyForm4Rows(shiftCompany(company, formAt)), /invalid company\.idx rows: \d+ of \d+ rows do not end/);
  // Every row shifted alike: the CIK column is uniform again, the Form 4 lines are still found and do not parse.
  const all = body => { const l = body.split(/\r?\n/), at = l.findIndex(x => /^-+\s*$/.test(x)); return l.map((x, i) => (i > at && x.trim() ? ' '.repeat(20) + x : x)).join('\n'); };
  assert.throws(() => api.parseDailyForm4Rows(all(form)), /42 Form 4 lines listed, 0 parsed, 42 not parsed/);
  assert.throws(() => api.parseDailyCompanyForm4Rows(all(company)), /42 Form 4 lines listed, 0 parsed, 42 not parsed/);
  assert.throws(() => api.parseDailyForm4Rows(dashOneRow(form)), /1 of \d+ rows do not end in CIK, date and path/);
  assert.throws(() => api.parseDailyCompanyForm4Rows(dashOneRow(company)), /1 of \d+ rows do not end in CIK, date and path/);
  const lines = company.split(/\r?\n/);
  const first4 = lines.findIndex(l => ['4', '4/A'].includes(l.slice(formAt, formAt + 12).trim()));
  const cutOff = lines.map((l, i) => (i === first4 ? l.slice(0, formAt) + '4' : l)).join('\n'); // row ends before CIK
  assert.throws(() => api.parseDailyCompanyForm4Rows(cutOff), /1 of \d+ rows do not end in CIK, date and path/);
});

test('other form types and digits in company names never count as Form 4 lines', () => {
  const { api } = loadDaily();
  const path4 = n => `edgar/data/101/0000000101-26-00000${n}.txt`;
  const formBody = ['424B2       ACME CORP 4                                101         20261207    ' + path4(1),
    '40-F        BRAVO 4 LTD                                 202         20261207    ' + path4(2)].join('\n');
  assert.deepEqual(Array.from(api.parseDailyForm4Rows(formBody)), []);
});

test('an index without any Form 4 line is still a valid empty day', () => {
  const { api } = loadDaily();
  const noForm4 = fixture('form.20261204.sample.idx').split(/\r?\n/).filter(l => !/^4(?:\/A)?\s/.test(l)).join('\n');
  assert.deepEqual(Array.from(api.parseDailyForm4Rows(noForm4)), []);
  const company = fixture('company.20261204.sample.idx').split(/\r?\n/).filter(l => !/\s4(?:\/A)?\s+\d+\s+\d{8}\s+edgar/.test(l)).join('\n');
  assert.deepEqual(Array.from(api.parseDailyCompanyForm4Rows(company)), []);
});

test('main keeps the cursor and fails loud when the recent day index rows no longer parse', async () => {
  const company = fixture('company.20261204.sample.idx');
  const formAt = company.split(/\r?\n/).find(l => /^Company Name\s+Form Type\s+CIK\s*$/.test(l)).indexOf('Form Type');
  for (const [source, body] of [['form', dashed(fixture('form.20261204.sample.idx'))], ['company', dashed(company)],
    ['form', shiftForm(fixture('form.20261204.sample.idx'))], ['company', shiftCompany(company, formAt)],
    ['form', shortForm(fixture('form.20261204.sample.idx'))], ['company', shortCompany(company, formAt)],
    ['company', mismatchCik(company)]]) {
    const r = await loadDaily({ now: '2026-12-05T17:00:00Z', cursor: '20261203',
      listed: [...posted], responses: { '20261204': source === 'form' ? 200 : 403 },
      companyResponses: { '20261204': 200 },
      formBodies: source === 'form' ? { '20261204': body } : {},
      companyBodies: source === 'company' ? { '20261204': body } : {},
      watchlistCik: '0001555279' }).run();
    assert.equal(r.exit, 1, source);
    assert.equal(r.cursor, '20261203', source);
    assert.match(r.logs.join('\n'), /::warning::\[20261204\] index fetch ERROR: .*(0 parsed|\d+ of \d+ rows do not end)/, source);
    assert.ok(!r.logs.some(l => /\[20261204\] form-4 rows=0/.test(l)), source + ': no silent empty day');
  }
});

// Pre-review of round 5: the searches for a damaged 4 missed rows shifted to the left. The rule is now one for all rows.
test('any damaged row, of any form type and shifted either way, or an index without rows is invalid', async () => {
  const { api } = loadDaily();
  const cuts = { left: l => l.trimEnd().slice(3, -30), right: l => ' '.repeat(5) + l.trimEnd().slice(0, -30), pipes: l => l.trim().replace(/\s{2,}/g, '|'),
    typeOnly: l => l.slice(0, 12), endOfPath: l => l.trimEnd().slice(0, -5), moved: l => ' '.repeat(20) + l,
    spacedDate: l => l.replace(/2026(\d\d)(\d\d)(?=\s+edgar)/, '2026 $1 $2') };
  for (const [source, parse] of [['form', api.parseDailyForm4Rows], ['company', api.parseDailyCompanyForm4Rows]]) {
    const lines = fixture(`${source}.20261204.sample.idx`).split(/\r?\n/);
    const rowAt = lines.map((l, i) => (/edgar\/data\//.test(l) ? i : -1)).filter(i => i >= 0);
    for (const [name, cut] of Object.entries(cuts)) {
      for (const at of [rowAt[0], rowAt[rowAt.length - 1]]) {
        const body = lines.map((l, i) => (i === at ? cut(l) : l)).join('\n');
        assert.throws(() => parse(body), new RegExp(`invalid ${source}\\.idx rows: 1 of \\d+ rows do not end`), `${source} ${name}`);
      }
    }
    assert.throws(() => parse(lines.slice(0, rowAt[0]).join('\n')), /no data rows at all/, source + ': header only');
    const dash = lines.findIndex(l => /^-+\s*$/.test(l));
    const short = lines.map((l, i) => (i === dash ? '-----' : i === rowAt[0] ? cuts.left(l) : l)).join('\n');
    assert.throws(() => parse(short), /1 of \d+ rows do not end/, source + ': a shorter dashed line switches nothing off');
    // A full index (more than 500 rows) without one Form 4 is a cut file, never a quiet day; a short one still is.
    const other = lines[rowAt.find(i => !/(^|\s)4(?:\/A)?\s/.test(lines[i]))];
    const many = n => [...lines.slice(0, dash + 1), ...Array(n).fill(other)].join('\n');
    assert.throws(() => parse(many(501)), /501 rows, but no Form 4 line/, source);
    assert.deepEqual(Array.from(parse(many(500))), [], source);
  }
  const company = fixture('company.20261204.sample.idx').split(/\r?\n/).map(l => (/\s4(?:\/A)?\s+\d+\s+\d{8}\s+edgar/.test(l) ? cuts.left(l) : l)).join('\n');
  const r = await loadDaily({ now: '2026-12-05T17:00:00Z', cursor: '20261203', listed: [...posted],
    responses: { '20261204': 403 }, companyResponses: { '20261204': 200 }, formBodies: {},
    companyBodies: { '20261204': company }, watchlistCik: '0001555279' }).run();
  assert.deepEqual([r.exit, r.cursor], [1, '20261203'], 'the day is not stored as a valid empty day');
});
