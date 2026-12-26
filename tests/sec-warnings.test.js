'use strict';
// tests/sec-warnings.test.js: warning signs from SEC filing lists. Lists: cuts of real submissions files of 2026-12-22 (relevant forms since June 2024 and the oldest row).
const test = require('node:test'), assert = require('node:assert/strict');
const { readList, judge, classify, headingIn, olderPages, windowStart, buildFile, fileErrors, lossErrors } = require('../lib/sec-warnings.js');
const LISTS = require('./fixtures/sec-warnings/lists.json');
const DAY = '2026-12-22', ITEM = { '4.01': 'auditor-change', '4.02': 'non-reliance', '1.03': 'bankruptcy' };
/** Every 8-K item of these lists confirmed: the real texts are not part of the fixture. */
const confirmed = (subs) => {
  const texts = {}, r = subs.filings.recent;
  r.accessionNumber.forEach((a, i) => { for (const c of (r.items[i] || '').split(',')) if (ITEM[c]) (texts[a] = texts[a] || {})[ITEM[c]] = 'heading'; });
  return texts;
};
const read = (t, opt) => classify(LISTS[t], { asOf: DAY, texts: confirmed(LISTS[t]), ...opt });
const short = (r) => r.signs.map((s) => [s.kind, s.form, s.filed].join(' '));
/** Invented list: [form, filed, event, items], newest last. */
const list = (rows, more = {}) => ({ cik: 7, name: 'Firm Inc', formerNames: [], ...more, filings: { files: more.files || [], recent: { accessionNumber: rows.map((_, i) => '0000000007-26-' + String(i + 1).padStart(6, '0')), form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), reportDate: rows.map((r) => r[2] || ''), items: rows.map((r) => r[3] || ''), primaryDocument: rows.map(() => 'd.htm') } } });
const OLD = ['10-K', '2020-02-20', '2019-12-31'], Q3 = ['10-Q', '2026-11-05', '2026-09-30'];

test('real firms: withdrawn statements and late reports, newest first, with address and later report', () => {
  assert.deepEqual(short(read('HUBG')), ['late-quarterly NT 10-Q 2026-11-10', 'late-quarterly NT 10-Q 2026-08-11', 'late-quarterly NT 10-Q 2026-05-12', 'non-reliance 8-K 2026-05-12', 'late-annual NT 10-K 2026-03-03', 'non-reliance 8-K 2026-02-05']);
  const hub = read('HUBG');
  assert.deepEqual([hub.check, hub.reason, hub.from], ['full', null, '2024-12-22']);
  assert.equal(hub.signs[3].url, 'https://www.sec.gov/Archives/edgar/data/940942/000119312526218141/0001193125-26-218141-index.htm');
  assert.ok(hub.signs.every((s) => s.nextReport === null), 'no report since');
  const drvn = read('DRVN').signs;
  assert.deepEqual(drvn.map((s) => s.nextReport?.filed), [undefined, undefined, '2026-06-11', '2026-05-19', undefined]);
  assert.deepEqual(short(read('WOLF')), ['bankruptcy 8-K 2025-09-30', 'bankruptcy 8-K 2025-09-10', 'bankruptcy 8-K 2025-07-01']);
});

test('the report after a late notice is the one for the same period; a notice without a period takes the first one', () => {
  assert.deepEqual(read('NVDA').signs.map((s) => [s.filed, s.nextReport.form, s.nextReport.filed]), [['2026-12-04', '10-Q', '2026-12-09']]);
  // The 10-Q of 18 November was for June; the one for September came a day later.
  assert.equal(read('NUTX').signs[0].nextReport.filed, '2025-11-19');
  // The notice came after the 10-K itself: the corrected one of April counts, not next year's.
  const [late] = read('TBBK').signs;
  assert.deepEqual([late.kind, late.nextReport.form, late.nextReport.filed], ['late-annual', '10-K/A', '2025-04-07']);
  const skipped = classify(list([OLD, ['NT 10-Q', '2025-11-14', '2025-09-30'], ['10-K', '2026-04-01', '2025-12-31'], ['10-Q', '2026-05-05', '2026-03-31'], Q3]), { asOf: DAY });
  assert.equal(skipped.signs[0].nextReport, null, 'the report of another period is not the late one');
});

test('a correction is folded into its original by the day of the event', () => {
  const [, sign, ...rest] = read('TBBK').signs;
  assert.deepEqual([sign.form, sign.filed, sign.amended.map((a) => a.filed + ' ' + a.accn), rest.length], ['8-K', '2025-03-04', ['2025-03-10 0002039852-25-000058'], 0]);
  // Same item, another event: an entry of its own.
  assert.deepEqual(short(read('AHRT')), ['auditor-change 8-K/A 2026-03-05', 'auditor-change 8-K 2025-06-24']);
  assert.deepEqual(read('AHRT').signs.map((s) => s.amends), [null, null]);
  // No original with this item, and an original older than the look-back.
  assert.deepEqual(short(read('CHRN')), ['auditor-change 8-K/A 2026-05-05']);
  assert.deepEqual([short(read('CTBI')), read('CTBI').signs[0].amends.filed], [['auditor-change 8-K/A 2025-03-05'], '2024-10-25']);
});

test('without the text there is no sign, and never nothing', () => {
  const base = '0002039852-25-000053', fix = '0002039852-25-000058', at = (texts) => { const r = read('TBBK', { texts }); return [r.signs.filter((s) => s.kind === 'non-reliance').map((s) => s.form + s.amended.length), r.unclear.map((u) => u.form + ' ' + u.why)]; };
  assert.deepEqual(at({}), [[], ['8-K/A text-not-read', '8-K text-not-read']]);
  assert.deepEqual(at({ [base]: { 'non-reliance': 'none' }, [fix]: { 'non-reliance': 'mention' } }), [[], ['8-K/A code-and-text-differ', '8-K code-and-text-differ']]);
  assert.deepEqual(at({ [base]: { 'non-reliance': 'mention' } }), [[], ['8-K/A text-not-read', '8-K code-and-text-differ']], 'a mention is no heading');
  assert.deepEqual(at({ [base]: { 'non-reliance': 'heading' }, [fix]: { 'non-reliance': 'mention' } }), [['8-K1'], []], 'a correction may only refer to the item');
  assert.deepEqual(at({ [base]: { 'non-reliance': 'heading' }, [fix]: { 'non-reliance': 'none' } }), [['8-K0'], ['8-K/A code-and-text-differ']]);
  assert.deepEqual(at({ [base]: { 'non-reliance': 'none' }, [fix]: { 'non-reliance': 'heading' } }), [['8-K/A0'], ['8-K code-and-text-differ']]);
  assert.deepEqual(at({ [base]: { 'auditor-change': 'heading' }, [fix]: {} }), [[], ['8-K/A text-not-read', '8-K text-not-read']], 'the text of one item says nothing about another');
  const gva = read('GVA', { texts: { '0000861459-26-000006': { bankruptcy: 'none' } } });
  assert.deepEqual([gva.check, gva.signs, gva.unclear.map((u) => u.kind + ' ' + u.why)], ['full', [], ['bankruptcy code-and-text-differ']]);
  const both = classify(list([OLD, ['8-K', '2026-01-08', '2026-01-05', '4.01,4.02,9.01'], Q3]), { asOf: DAY, texts: { '0000000007-26-000002': { 'auditor-change': 'heading', 'non-reliance': 'none' } } });
  assert.deepEqual([both.signs.map((s) => s.kind), both.unclear.map((u) => u.kind)], [['auditor-change'], ['non-reliance']]);
});

test('what could be checked at all', () => {
  const state = (t, opt) => { const r = read(t, opt); return [r.check, r.reason, r.from, r.signs.length + r.unclear.length]; };
  assert.deepEqual(state('AAPL'), ['full', null, '2024-12-22', 0]);
  assert.deepEqual(state('AMX'), ['late-reports-only', null, '2024-12-22', 1], 'a foreign filer has no 8-K');
  assert.deepEqual(state('OCTV'), ['full', null, '2026-05-12', 1], 'a young registrant from its first report on, not from its first paper');
  assert.deepEqual(state('JHX'), ['full', null, '2026-04-01', 0], 'a firm that filed as a foreign one until 31 March');
  assert.deepEqual(state('WFRD').slice(0, 3), ['none', 'no-regular-reports', null], 'its duty to report ended after the last report');
  assert.deepEqual(state('AAPL', { pending: true }), ['none', 'filing-not-seen-yet', null, 0]);
  assert.deepEqual(state('HUBG', { pending: true }), ['none', 'filing-not-seen-yet', null, 6], 'facts about past days stay');
  assert.deepEqual(judge(null, { asOf: DAY, cik: '0000000007' }), { check: 'none', reason: 'list-not-read', from: null, signs: [], unclear: [] });
  const only = (rows, asOf = DAY) => { const r = classify(list(rows), { asOf }); return r.check + ' ' + (r.reason || r.from); };
  assert.equal(only([OLD, ['8-K', '2026-12-01', '2026-12-01', '8.01']]), 'none no-regular-reports', 'an 8-K alone is no regular report');
  assert.equal(only([OLD, ['10-Q', '2026-06-05', '2026-03-31']]), 'full 2024-12-22', '200 days');
  assert.equal(only([OLD, ['10-Q', '2026-06-04', '2026-03-31']]), 'none no-regular-reports', '201 days');
  assert.equal(only([OLD, ['10-Q', '2025-11-05', '2025-09-30'], ['NT 10-Q', '2026-11-09', '2026-09-30']]), 'full 2024-12-22', 'a late notice shows that the firm still reports');
  assert.equal(only([OLD, Q3, ['6-K', '2026-11-20']]), 'late-reports-only 2024-12-22', 'now a foreign filer');
  assert.equal(only([['20-F', '2025-08-20', '2025-03-31']]), 'late-reports-only 2025-08-20');
  assert.equal(only([['N-CSR', '2026-11-20']]), 'none no-regular-reports');
});

test('older pages: a list that does not reach back far enough is not read until its pages are', () => {
  assert.deepEqual(olderPages(LISTS.CRWV, DAY), ['CIK0001769628-submissions-001.json']);
  assert.deepEqual([olderPages(LISTS.AAPL, DAY), olderPages(LISTS.JPM, DAY).length > 5], [[], true]);
  assert.deepEqual([read('CRWV').check, read('CRWV').reason, read('JPM').reason], ['none', 'list-not-read', 'list-not-read']);
  // The content of this page is invented.
  const page = list([['S-1', '2024-03-11'], ['8-K', '2025-04-02', '2025-03-28', '4.01']]).filings.recent, name = 'CIK0001769628-submissions-001.json';
  const r = read('CRWV', { pages: { [name]: page } });
  assert.deepEqual([r.check, r.from, r.unclear.map((u) => u.filed)], ['full', '2025-04-02', ['2025-04-02']]);
  assert.throws(() => read('AAPL', { pages: {} }) && classify({ filings: { files: [], recent: { ...LISTS.AAPL.filings.recent, items: undefined } } }, { asOf: DAY }), /missing columns/);
});

test('look-back of 24 months, future rows and forms that only look alike', () => {
  assert.deepEqual([windowStart('2026-12-26'), windowStart('2028-02-29'), windowStart('2027-03-31')], ['2024-12-26', '2026-02-28', '2025-03-31']);
  const rows = [OLD, ['NT 10-K', '2024-12-21', '2024-09-30'], ['NT 10-K', '2024-12-22', '2024-09-30'], ['NT 11-K', '2026-06-30'], ['NT N-CEN', '2026-03-16'], ['NT-NCSR', '2026-03-10'], ['8-K12B', '2026-02-02', '2026-02-02', '4.01'], ['8-K', '2026-03-02', '2026-03-02', '2.04,3.01'], ['SC 13D', '2026-03-03', '', '4.02'], Q3, ['NT 10-Q', '2026-12-23', '2026-09-30']];
  const r = classify(list(rows), { asOf: DAY, texts: { '0000000007-26-000007': { 'auditor-change': 'heading' } } });
  assert.deepEqual(short(r), ['auditor-change 8-K12B 2026-02-02', 'late-annual NT 10-K 2024-12-22']);
  // The same stored list a day later: the look-back moves on, the list need not be read again.
  assert.deepEqual(short(judge(readList(list(rows), { asOf: DAY }), { asOf: '2026-12-23', cik: '0000000007', texts: { '0000000007-26-000007': { 'auditor-change': 'heading' } } })), ['auditor-change 8-K12B 2026-02-02']);
});

test('the name of the filing day only when it was another name', () => {
  assert.deepEqual(read('RJET').signs.map((s) => s.nameThen), [null, 'MESA AIR GROUP INC', 'MESA AIR GROUP INC', 'MESA AIR GROUP INC', 'MESA AIR GROUP INC', 'MESA AIR GROUP INC']);
  assert.ok(LISTS.NUTX.formerNames.length > 0 && read('NUTX').signs.every((s) => s.nameThen === null), '"Nutex Health, Inc." is no other name than "Nutex Health Inc."');
});

// Two paragraphs of BigBear.ai's 8-K of 2025-03-18 (0001193125-25-056086): a reference first, then the heading in a table with a thin space.
const REFERENCE = '<p style="margin-top:6pt">As described in Item 4.02 of this Current Report on Form <span style="white-space:nowrap">8-K,</span> BigBear.ai Holdings, Inc. (the &#8220;Company&#8221;) has identified the need to restate certain Prior Financial Statements (as defined below).</p>';
const HEADING = '<table><tr style="page-break-inside:avoid">\n<td style="width:11%"><span style="font-weight:bold">Item&#8201;4.02.</span></td>\n<td> <p style="font-weight:bold"><span style="white-space:nowrap">Non-Reliance</span> on Previously Issued Financial Statements or a Related Audit Report or Completed Interim Review </p></td></tr></table>';

test('the heading of the item, however it is typed', () => {
  const p = (s) => '<html><body><p>Item 9.01 Exhibits</p><p>' + s + '</p><p>On March 17, 2025, the Board concluded.</p></body></html>';
  assert.equal(headingIn('<html>' + REFERENCE + HEADING + '</html>', 'non-reliance'), 'heading');
  assert.equal(headingIn('<html>' + REFERENCE + '</html>', 'non-reliance'), 'mention', 'the same document without its heading');
  for (const s of ['Item 4.02 Non-Reliance on Previously\nIssued Financial Statements', 'Item 4.02(a)&nbsp;&nbsp;Non&#8209;Reliance on Previously Issued Financial Statements', 'ITEM&#160;4.02: NON&#x2010;RELIANCE ON PREVIOUSLY ISSUED FINANCIAL STATEMENTS', 'It<b>em</b> <i>4</i>.02 &ndash; Non<span>-</span>Reliance on Previously Issued Financial Statement', '4.02 Non-Reliance on Previously Issued Financial Statements', 'Non-Reliance on Previously Issued Financial Statements or a Related Audit Report',
    'Item</p><p>4.02</p><p>&nbsp;</p><p>Non-reliance on previously issued financial statements', 'Items 2.02, 4.02 and 9.01. Non-Reliance on Previously Issued Financial Statements', 'Section 4 - Matters Related to Accountants and Financial Statements Item 4.02 Non-Reliance on Previously Issued Financial Statements']) assert.equal(headingIn(p(s), 'non-reliance'), 'heading', s);
  for (const s of ["Item 4.01 Changes in Registrant&rsquo;s Certifying Accountant.", 'Item 4.01. Change in Certifying Accountant', "Item 4.01 Changes in the Company's Independent Registered Public Accounting Firm"]) assert.equal(headingIn(p(s), 'auditor-change'), 'heading', s);
  assert.equal(headingIn(p('Item 1.03 Bankruptcy or Receivership.'), 'bankruptcy'), 'heading');
  assert.equal(headingIn('FORM 8-K\n\nItem 4.02  Non-Reliance on Previously Issued\nFinancial Statements\n\nOn March 17', 'non-reliance'), 'heading', 'a plain text file');
});

test('no heading: another title under the number, another number over the title, an empty item, a sentence', () => {
  const p = (...l) => '<html>' + l.map((s) => '<p>' + s + '</p>').join('') + '</html>';
  assert.equal(headingIn(p('Item 1.03 Creation of a Direct Financial Obligation', 'On that day the Company issued notes.'), 'bankruptcy'), 'mention');
  assert.equal(headingIn(p('Item 2.03 Creation of a Direct Financial Obligation'), 'bankruptcy'), 'none');
  assert.equal(headingIn(p('Item 14.02 Non-Reliance on Previously Issued Financial Statements'), 'non-reliance'), 'mention');
  assert.equal(headingIn(p('Item 4.01', 'Non-Reliance on Previously Issued Financial Statements'), 'non-reliance'), 'mention');
  assert.equal(headingIn(p('Item 4.02 Non-Reliance on Previously Issued Financial Statements', 'Not applicable.', 'Item 8.01 Other Events'), 'non-reliance'), 'mention');
  assert.equal(headingIn(p('The Audit Committee discussed the matters in this Item 4.02 with the auditor.'), 'non-reliance'), 'mention');
  assert.equal(headingIn(p('Item 8.01 Other Events', 'The Company opened a plant.'), 'non-reliance'), 'none');
});

const TICKERS = { HUBG: '0000940942', AAPL: '0000320193', AMX: '0001129137', AES: null };
const file = () => { const firms = {}; for (const [t, cik] of Object.entries(TICKERS)) if (cik) firms[cik] = read(t); return buildFile({ asOf: DAY, indexedThrough: '2026-12-21', tickers: TICKERS, firms }); };

test('the file: lists with a ticker field, counts, and what forbids publishing it', () => {
  const good = file();
  assert.deepEqual(good.counts, { listings: 4, full: 2, lateReportsOnly: 1, none: 0, withSigns: 2, unclear: 0, without: { 'not-in-sec-ticker-list': 1 } });
  assert.deepEqual([good.schema, good.windowStart, good.rows.map((r) => r.ticker), good.without], ['sec-warnings/v1', '2024-12-22', ['AAPL', 'AMX', 'HUBG'], [{ ticker: 'AES', reason: 'not-in-sec-ticker-list' }]]);
  assert.deepEqual(fileErrors(good, DAY), []);
  const hub = (f) => f.rows[2], breaks = {
    'schema or fields': (f) => { f.extra = 1; }, 'built for': (f) => { f.asOf = '2026-12-21'; }, 'look-back': (f) => { f.windowStart = '2024-12-23'; }, 'filing days behind': (f) => { f.indexedThrough = '2026-12-15'; }, indexedThrough: (f) => { f.indexedThrough = DAY; }, 'only 0 of 1': (f) => { f.rows = []; Object.assign(f.counts, { listings: 1, full: 0, lateReportsOnly: 0, withSigns: 0 }); },
    'ticker twice': (f) => { f.rows.push(f.rows[2]); }, counts: (f) => { f.counts.withSigns = 1; }, 'state of the check': (f) => { hub(f).check = 'none'; }, 'HUBG: sign': (f) => { hub(f).signs[0].kind = 'delisting'; },
    'HUBG: sign ': (f) => { hub(f).signs[0].url = 'https://example.com/'; }, 'next report': (f) => { read('DRVN').signs[2].nextReport.form && (hub(f).signs[0].nextReport = { filed: '2026-01-01', form: '10-Q', url: hub(f).signs[0].url }); },
    'unclear entry': (f) => { hub(f).unclear.push({ kind: 'bankruptcy' }); }, 'former name': (f) => { hub(f).signs[0].nameThen = '<b>'; }, 'listings were checked': (f) => { for (const r of f.rows.slice(0, 2)) Object.assign(r, { check: 'none', reason: 'list-not-read', from: null }); f.counts.full = 1; f.counts.lateReportsOnly = 0; f.counts.none = 2; },
  };
  for (const [what, change] of Object.entries(breaks)) { const f = file(); change(f); assert.ok(fileErrors(f, DAY).some((e) => e.includes(what.trim())), what + ' -> ' + fileErrors(f, DAY)); }
});

test('a new file never takes rows or signs away without a reason', () => {
  const many = (n, full = n) => buildFile({ asOf: DAY, indexedThrough: '2026-12-21', tickers: { ...TICKERS, ...Object.fromEntries(Array.from({ length: n }, (_, i) => ['T' + i, String(i + 1).padStart(10, '0')])) },
    firms: { ...Object.fromEntries(Object.entries(TICKERS).filter(([, c]) => c).map(([t, c]) => [c, read(t)])), ...Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1).padStart(10, '0'), i < full ? { check: 'full', reason: null, from: '2024-12-22', signs: [], unclear: [] } : { check: 'none', reason: 'list-not-read', from: null, signs: [], unclear: [] }])) } });
  const old = many(997); // 1,000 rows, 999 of them fully checked
  assert.deepEqual(lossErrors(old, old), []);
  assert.deepEqual([lossErrors(many(968), old), lossErrors(many(966), old)], [[], ['only 969 rows after 1000', 'only 968 fully checked rows after 999']]);
  assert.deepEqual(lossErrors(many(997, 900), old), ['only 902 fully checked rows after 999'], 'the rows are there, but not checked');
  assert.deepEqual(lossErrors(many(900), old, { shrink: true }), []);
  const lose = (change, accept) => { const f = file(); change(f, f.rows.find((r) => r.ticker === 'HUBG')); return lossErrors(f, file(), { shrink: true, ...accept }); }, gone = '0001193125-26-039396';
  assert.deepEqual(lose((f, hub) => { hub.signs.pop(); }), ['HUBG: sign non-reliance of 2026-02-05 (' + gone + ') would vanish']);
  assert.deepEqual(lose((f, hub) => { hub.signs.pop(); }, { lost: [gone] }), []);
  assert.equal(lose((f, hub) => { hub.signs.pop(); }, { lost: ['0001193125-26-000000'] }).length, 1, 'another accession accepts nothing');
  assert.deepEqual(lose((f, hub) => { hub.signs.pop(); f.windowStart = '2026-02-06'; }), [], 'older than the look-back');
  assert.deepEqual(lose((f, hub) => { hub.signs[3].amended.push(hub.signs.pop()); }), [], 'now the correction of another sign');
  assert.equal(lose((f, hub) => { const s = hub.signs.pop(); hub.unclear.push({ ...s, why: 'code-and-text-differ' }); }).length, 1, 'no longer confirmed');
  assert.deepEqual(lose((f) => { f.rows = f.rows.filter((r) => r.ticker !== 'HUBG'); }), [], 'the listing left the export');
  assert.equal(lose((f) => { f.rows = f.rows.filter((r) => r.ticker !== 'HUBG'); f.without.push({ ticker: 'HUBG', reason: 'not-in-sec-ticker-list' }); }).length, 6, 'still listed, but without its firm');
  assert.match(lossErrors({ ...file(), asOf: '2026-12-21' }, file())[0], /newer/);
  for (const broken of [null, {}, { schema: 'sec-warnings/v1' }, { ...file(), schema: 'sec-warnings/v0' }]) assert.match(lossErrors(file(), broken)[0], /not readable/);
});
