'use strict';
// tests/sec-warnings.test.js: warning signs from SEC filing lists. Lists: cuts of real submissions files of 2026-12-22 (relevant forms since June 2024 and the oldest row).
const test = require('node:test'), assert = require('node:assert/strict');
const { readList, judge, classify, itemSays, olderPages, windowStart, buildFile, fileErrors, lossErrors } = require('../lib/sec-warnings.js');
const LISTS = require('./fixtures/sec-warnings/lists.json');
const DAY = '2026-12-22', ITEM = { '4.01': 'auditor-change', '4.02': 'non-reliance', '1.03': 'bankruptcy' };
/** Every 8-K item of these lists confirmed: the real texts are not part of the fixture. */
const confirmed = (subs) => {
  const texts = {}, r = subs.filings.recent;
  r.accessionNumber.forEach((a, i) => { for (const c of (r.items[i] || '').split(',')) if (ITEM[c]) (texts[a] = texts[a] || {})[ITEM[c]] = 'confirmed'; });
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
  assert.deepEqual(at({ [base]: { 'non-reliance': 'mention' } }), [[], ['8-K/A text-not-read', '8-K code-and-text-differ']], 'a mention confirms nothing');
  assert.deepEqual(at({ [base]: { 'non-reliance': 'confirmed' }, [fix]: { 'non-reliance': 'mention' } }), [['8-K1'], []], 'a correction may only refer to the item');
  assert.deepEqual(at({ [base]: { 'non-reliance': 'confirmed' }, [fix]: { 'non-reliance': 'none' } }), [['8-K0'], ['8-K/A code-and-text-differ']]);
  assert.deepEqual(at({ [base]: { 'non-reliance': 'none' }, [fix]: { 'non-reliance': 'confirmed' } }), [['8-K/A0'], ['8-K code-and-text-differ']]);
  assert.deepEqual(at({ [base]: { 'auditor-change': 'confirmed' }, [fix]: {} }), [[], ['8-K/A text-not-read', '8-K text-not-read']], 'the text of one item says nothing about another');
  const gva = read('GVA', { texts: { '0000861459-26-000006': { bankruptcy: 'none' } } });
  assert.deepEqual([gva.check, gva.signs, gva.unclear.map((u) => u.kind + ' ' + u.why)], ['full', [], ['bankruptcy code-and-text-differ']]);
  const both = classify(list([OLD, ['8-K', '2026-01-08', '2026-01-05', '4.01,4.02,9.01'], Q3]), { asOf: DAY, texts: { '0000000007-26-000002': { 'auditor-change': 'confirmed', 'non-reliance': 'none' } } });
  assert.deepEqual([both.signs.map((s) => s.kind), both.unclear.map((u) => u.kind)], [['auditor-change'], ['non-reliance']]);
});

test('what could be checked at all', () => {
  const state = (t, opt) => { const r = read(t, opt); return [r.check, r.reason, r.from, r.signs.length + r.unclear.length]; };
  assert.deepEqual(state('AAPL'), ['full', null, '2024-12-22', 0]);
  assert.deepEqual(state('AMX'), ['late-reports-only', null, '2024-12-22', 1], 'a foreign filer has no 8-K');
  assert.deepEqual(state('OCTV'), ['full', null, '2026-05-12', 1], 'a young registrant from its first report on, not from its first paper');
  assert.deepEqual(state('JHX'), ['full', null, '2026-04-01', 0], 'a firm that filed as a foreign one until 31 March');
  assert.deepEqual(state('WFRD').slice(0, 3), ['full', null, '2024-12-22'], 'a 15-12G for one class of paper; the shares go on trading and the firm goes on reporting');
  assert.deepEqual(state('AAPL', { pending: true }), ['none', 'filing-not-seen-yet', null, 0]);
  assert.deepEqual(state('HUBG', { pending: true }), ['none', 'filing-not-seen-yet', null, 6], 'facts about past days stay');
  assert.deepEqual(judge(null, { asOf: DAY, cik: '0000000007' }), { check: 'none', reason: 'list-not-read', from: null, signs: [], unclear: [] });
  const only = (rows, asOf = DAY) => { const r = classify(list(rows), { asOf }); return r.check + ' ' + (r.reason || r.from); };
  assert.equal(only([OLD, ['8-K', '2026-12-01', '2026-12-01', '8.01']]), 'none no-regular-reports', 'an 8-K alone is no regular report');
  assert.equal(only([OLD, ['10-Q', '2026-06-05', '2026-03-31']]), 'full 2024-12-22', '200 days');
  assert.equal(only([OLD, ['10-Q', '2026-06-04', '2026-03-31']]), 'none no-regular-reports', '201 days');
  assert.equal(only([OLD, ['10-Q', '2025-11-05', '2025-09-30'], ['NT 10-Q', '2026-11-09', '2026-09-30']]), 'full 2024-12-22', 'a late notice shows that the firm still reports');
  const F20 = ['20-F', '2026-03-20', '2025-12-31'], F6 = ['6-K', '2026-11-20'];
  assert.equal(only([OLD, F20, F6]), 'late-reports-only 2024-12-22');
  assert.equal(only([OLD, F20, F6, ['15F-12B', '2026-12-01']]), 'none no-regular-reports', 'a foreign firm that ended its duty to report');
  assert.equal(only([OLD, F20, F6, ['15-12G', '2026-12-01']]), 'late-reports-only 2024-12-22');
  const MOVED = ['8-K12B', '2026-12-16', '2026-12-16', '8.01'];
  assert.equal(only([['S-4', '2026-07-28'], MOVED]), 'none new-registrant', 'a new holding company: the reports stand under another number');
  assert.equal(only([['S-4', '2026-07-28'], MOVED, ['8-K', '2026-12-18', '2026-12-18', '8.01']]), 'none new-registrant');
  assert.equal(only([['S-4', '2026-07-28']]), 'none no-regular-reports', 'without the notice of a succession nothing is claimed');
  assert.equal(only([['8-K12B', '2026-07-01', '2026-07-01', '8.01'], Q3]), 'full 2026-07-01', 'once it reports itself: checked from its first report on');
  assert.equal(only([OLD, Q3, MOVED]), 'full 2024-12-22', 'the notice under the old number');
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
  const r = classify(list(rows), { asOf: DAY, texts: { '0000000007-26-000007': { 'auditor-change': 'confirmed' } } });
  assert.deepEqual(short(r), ['auditor-change 8-K12B 2026-02-02', 'late-annual NT 10-K 2024-12-22']);
  // The same stored list a day later: the look-back moves on, the list need not be read again.
  assert.deepEqual(short(judge(readList(list(rows), { asOf: DAY }), { asOf: '2026-12-23', cik: '0000000007', texts: { '0000000007-26-000007': { 'auditor-change': 'confirmed' } } })), ['auditor-change 8-K12B 2026-02-02']);
});

test('the name of the filing day only when it was another name', () => {
  assert.deepEqual(read('RJET').signs.map((s) => s.nameThen), [null, 'MESA AIR GROUP INC', 'MESA AIR GROUP INC', 'MESA AIR GROUP INC', 'MESA AIR GROUP INC', 'MESA AIR GROUP INC']);
  assert.ok(LISTS.NUTX.formerNames.length > 0 && read('NUTX').signs.every((s) => s.nameThen === null), '"Nutex Health, Inc." is no other name than "Nutex Health Inc."');
});

// Two paragraphs of BigBear.ai's 8-K of 2025-03-18 (0001193125-25-056086): a reference first, then the title of the item in a table with a thin space.
const REFERENCE = '<p style="margin-top:6pt">As described in Item 4.02 of this Current Report on Form <span style="white-space:nowrap">8-K,</span> BigBear.ai Holdings, Inc. (the &#8220;Company&#8221;) has identified the need to restate certain Prior Financial Statements (as defined below).</p>';
const HEADING = '<table><tr style="page-break-inside:avoid">\n<td style="width:11%"><span style="font-weight:bold">Item&#8201;4.02.</span></td>\n<td> <p style="font-weight:bold"><span style="white-space:nowrap">Non-Reliance</span> on Previously Issued Financial Statements or a Related Audit Report or Completed Interim Review </p></td></tr></table>';
const p = (...l) => '<html><body>' + l.map((s) => '<p>' + s + '</p>').join('') + '</body></html>', says = (kind, ...l) => itemSays(p(...l), kind);
const T401 = "Item 4.01 Changes in Registrant's Certifying Accountant.", T402 = 'Item 4.02 Non-Reliance on Previously Issued Financial Statements or a Related Audit Report or Completed Interim Review.', T103 = 'Item 1.03 Bankruptcy or Receivership.', T901 = 'Item 9.01 Financial Statements and Exhibits.';
const NO_RELIANCE = 'On March 17, 2025, the Board concluded that the financial statements for 2024 should no longer be relied upon.', DISMISSED = 'On May 5, 2026, the Audit Committee dismissed Example LLP as the independent registered public accounting firm.', PETITION = 'On May 5, 2026, the Company filed a voluntary petition under chapter 11 of the Bankruptcy Code.';

test('the item is found however its number and title are typed, and the text below confirms it', () => {
  assert.equal(itemSays('<html>' + REFERENCE + HEADING + '<p>' + NO_RELIANCE + '</p></html>', 'non-reliance'), 'confirmed');
  assert.equal(itemSays('<html>' + REFERENCE + '<p>' + NO_RELIANCE + '</p></html>', 'non-reliance'), 'mention', 'the same document without the item');
  for (const s of ['Item 4.02 Non-Reliance on Previously\nIssued Financial Statements', 'Item 4.02(a)&nbsp;&nbsp;Non&#8209;Reliance on Previously Issued Financial Statements', 'ITEM&#160;4.02: NON&#x2010;RELIANCE ON PREVIOUSLY ISSUED FINANCIAL STATEMENTS', 'It<b>em</b> <i>4</i>.02 &ndash; Non<span>-</span>Reliance on Previously Issued Financial Statement', '4.02 Non-Reliance on Previously Issued Financial Statements', 'Non-Reliance on Previously Issued Financial Statements or a Related Audit Report',
    'Item</p><p>4.02</p><p>&nbsp;</p><p>Non-reliance on previously issued financial statements', 'Items 2.02, 4.02 and 9.01. Non-Reliance on Previously Issued Financial Statements', 'Section 4 - Matters Related to Accountants and Financial Statements Item 4.02 Non-Reliance on Previously Issued Financial Statements', 'Item 4.02', 'Item 4.02 Restatement of Our Accounts', 'Item</p><p>4.02</p><p>Restatement of Our Accounts']) assert.equal(says('non-reliance', T901, s, NO_RELIANCE), 'confirmed', s);
  for (const s of ["Item 4.01 Changes in Registrant&rsquo;s Certifying Accountant.", 'Item 4.01. Change in Certifying Accountant', "Item 4.01 Changes in the Company's Independent Registered Public Accounting Firm"]) assert.equal(says('auditor-change', s, DISMISSED), 'confirmed', s);
  assert.equal(says('bankruptcy', T103, PETITION), 'confirmed');
  assert.equal(says('non-reliance', T402 + ' ' + NO_RELIANCE), 'confirmed', 'title and text in one paragraph');
  assert.equal(itemSays('FORM 8-K\n\nItem 4.02  Non-Reliance on Previously Issued\nFinancial Statements\n\nOn March 17 the Board concluded that the financial\nstatements should no longer\nbe relied upon.\n', 'non-reliance'), 'confirmed', 'a plain text file');
});

test('a title alone confirms nothing, and neither does what stands around the item', () => {
  for (const [kind, title, text] of [['auditor-change', T401, DISMISSED], ['non-reliance', T402, NO_RELIANCE], ['bankruptcy', T103, PETITION]]) {
    for (const [name, lines] of Object.entries({ 'no text': [title], 'press release only': [title, 'On May 5, 2026, the Company issued a press release. A copy is furnished as Exhibit 99.1 and is incorporated herein by reference.'], 'not applicable': [title, 'Not applicable.', 'Item 8.01 Other Events'], 'list of contents': [title, 'Item 8.01 Other Events', text], 'the title said again': [title, 'The information under ' + title.replace(/\.$/, '') + ' is furnished and has been posted.'],
      'under the exhibits': [title, T901, text], 'behind the signature': [title, 'SIGNATURE', text], 'in the list of exhibits': [title, 'EXHIBIT INDEX', text], 'in front of it': [text, title], 'under another item': ['Item 8.01 Other Events', text, title] })) assert.notEqual(says(kind, ...lines), 'confirmed', kind + ': ' + name);
    assert.equal(says(kind, title, 'Item 8.01 Other Events', title, text), 'confirmed', kind + ': contents first, the item later');
  }
  assert.equal(says('auditor-change', 'Item 4.01.', 'Dismissal of Independent Registered Public Accounting Firm', 'A press release was issued.'), 'mention', 'a title of its own is a title too');
  assert.equal(says('non-reliance', T402, 'Investors should not rely on forward-looking statements in this report, which were made today.'), 'mention');
  assert.equal(says('non-reliance', T402, 'The Amended and Restated Credit Agreement was filed as an exhibit to the report.'), 'mention');
  assert.equal(says('bankruptcy', T103, 'There are risks, for example that a large customer has filed for bankruptcy.'), 'mention');
  assert.equal(says('bankruptcy', 'Item 1.03 Creation of a Direct Financial Obligation', 'On that day the Company issued notes.'), 'mention');
  assert.equal(says('bankruptcy', 'Item 2.03 Creation of a Direct Financial Obligation'), 'none');
  assert.equal(says('non-reliance', 'Item 14.02 Non-Reliance on Previously Issued Financial Statements', NO_RELIANCE), 'mention');
  assert.equal(says('non-reliance', 'Item 4.01', 'Non-Reliance on Previously Issued Financial Statements', NO_RELIANCE), 'mention');
  assert.equal(says('non-reliance', 'The Audit Committee discussed the matters in this Item 4.02 with the auditor.', NO_RELIANCE), 'mention');
  assert.equal(says('non-reliance', 'Item 4.02 of this report is important.', NO_RELIANCE), 'mention', 'a sentence that starts with the number');
  assert.equal(says('non-reliance', 'Item 8.01 Other Events', 'The Company opened a plant.'), 'none');
});

test('a part of the same report taken in by reference counts when it speaks of the matter itself; an exhibit or another report does not', () => {
  const taken = (what) => 'The information set forth in ' + what + ' is incorporated herein by reference.';
  assert.equal(says('bankruptcy', 'Introductory Note', PETITION, 'Item 1.01 Entry into an Agreement', 'x', T103, taken('the Introductory Note and Item 1.01')), 'confirmed');
  assert.equal(says('non-reliance', 'Item 2.02 Results', NO_RELIANCE, T402, taken('Item 2.02 of this report')), 'confirmed');
  assert.equal(says('non-reliance', 'Item 2.02 Results', 'Sales were reported.', T402, taken('Item 2.02 of this report')), 'mention');
  assert.equal(says('non-reliance', 'Item 2.02 Results', NO_RELIANCE, T402, taken('Exhibit 99.1')), 'mention');
  assert.equal(says('non-reliance', 'Item 2.02 Results', NO_RELIANCE, T402, 'Item 2.02 above shall not be deemed incorporated by reference in any filing.'), 'mention');
  assert.equal(says('auditor-change', T401, 'Explanatory Note', 'The merger was closed.', DISMISSED), 'confirmed', 'a note inside the item does not end it');
});

test('a denial, a filing taken back and standard clauses confirm nothing', () => {
  for (const [kind, title, ...lines] of [['auditor-change', T401, 'There has been no change of the Company&rsquo;s auditor; Example LLP was retained for fiscal 2026.'], ['auditor-change', T401, 'The Company has not dismissed its independent auditor.'],
    ['non-reliance', T402, 'The previously issued financial statements did not require restatement and can be relied upon.'], ['non-reliance', T402, 'No restatement of the financial statements was required.'], ['non-reliance', T402, 'The Company has not concluded that any of its financial statements should no longer be relied upon.'],
    ['bankruptcy', T103, 'The Company has not filed a petition for bankruptcy.'], ['bankruptcy', T103, 'No petition for bankruptcy was filed.'],
    ['non-reliance', T402, 'The Company hereby withdraws its Current Report on Form 8-K filed under Item 4.02, which said that the financial statements should no longer be relied upon.', 'The previously issued financial statements remain reliable.'],
    ['non-reliance', T402, 'The Original Form 8-K is hereby withdrawn.'], ['non-reliance', T402, 'The Original Form 8-K was filed under Item 4.02 in error.'], ['auditor-change', T401, 'The Company checked the box for Item 4.01 in error.']]) assert.equal(says(kind, title, ...lines), 'none', lines[0]);
  assert.equal(says('non-reliance', 'Explanatory Note', 'This amendment withdraws the Original Form 8-K.', T402, 'The financial statements can be used.'), 'none', 'taken back in the note in front');
  // Something else is withdrawn, or the event is reported all the same: a sentence that reports it wins.
  for (const line of ['Example LLP advised the Company that it was withdrawing its audit report dated March 14, 2025 and that disclosure should be made to prevent future reliance on it.', 'The Company is also withdrawing its previously issued fiscal 2026 guidance furnished in its Current Report on Form 8-K dated May 5, 2026.',
    'The Company withdraws the Original Form 8-K.', 'No restatement of the other periods is required.']) for (const order of [[line, NO_RELIANCE], [NO_RELIANCE, line]]) assert.equal(says('non-reliance', T402, ...order), 'confirmed', line);
  assert.equal(says('non-reliance', T402, 'The Company is withdrawing its guidance furnished in its Current Report on Form 8-K under Item 2.02, and the financial statements should no longer be relied upon.'), 'confirmed', 'one sentence for both');
  assert.equal(says('non-reliance', T402, 'Example LLP withdrew the audit report named in the Original Form 8-K, and the financial statements should no longer be relied upon.'), 'confirmed', 'the audit report is withdrawn');
  assert.equal(says('non-reliance', T402, 'The Company withdraws its Current Report on Form 8-K with the results of May 5, 2026, because the financial statements in it should no longer be relied upon.'), 'confirmed', 'the report of another event');
  assert.equal(says('auditor-change', T401, 'Example LLP withdrew as the Company&rsquo;s independent registered public accounting firm by written notice.'), 'confirmed');
  for (const [kind, title, line] of [['non-reliance', T402, 'This report amends and restates the Original Form 8-K in its entirety, as filed.'], ['non-reliance', T402, 'The Third Restated Certificate of Incorporation was filed with this report.'], ['bankruptcy', T103, 'The administrator of the ESPP will be appointed by the Board and has full authority.'],
    ['bankruptcy', T103, 'The Indenture was entered into and contains certain events of bankruptcy, insolvency or reorganization.'], ['bankruptcy', T103, 'The agreement was approved and has customary events of default, including bankruptcy.']]) assert.equal(says(kind, title, line), 'mention', line);
  for (const line of [NO_RELIANCE, 'The financial statements should not be relied upon.', 'The statements have not been restated yet and should no longer be relied upon.', 'The Company withdrew its earnings release, and the financial statements in it should no longer be relied upon.']) assert.equal(says('non-reliance', T402, line), 'confirmed', line);
  assert.equal(says('bankruptcy', T103, 'The parent has not filed a petition for bankruptcy.', 'Its subsidiary filed a voluntary petition under Chapter 11.'), 'confirmed', 'another sentence reports the event');
  assert.equal(says('bankruptcy', T103, 'On May 5, 2026, joint administrators were appointed.'), 'confirmed');
});

test('real cases (cuts, 26.12.2026): what blind readers found in the originals', () => {
  // SHAZ 0001493152-26-043802: the wrong title above a press release notice. JOBY 0001819848-26-000165 and SYBT 0001437749-25-022385: titles of their own above a real change.
  assert.equal(says('auditor-change', T401, 'On September 23, 2026, SharonAI Holdings Inc. (the “Company”) issued a press release. A copy of the press release is furnished as Exhibit 99.1 to this Current Report on Form 8-K and is incorporated herein by reference.',
    'The information in this Item 7.01, including Exhibit 99.1, is being furnished and shall not be deemed “filed” for purposes of Section 18 of the Securities Exchange Act of 1934.', T901, '99.1 Press Release dated September 23, 2026'), 'mention', 'SHAZ');
  assert.equal(says('auditor-change', 'Item 4.01.', 'Dismissal of Independent Registered Public Accounting Firm', 'On March 2, 2026, the Audit Committee (the “Audit Committee”) of the Board of Directors of Joby Aviation, Inc. (the “Company”) approved the dismissal of Deloitte &amp; Touche LLP (“Deloitte”) as the Company&#8217;s independent registered public accounting firm.'), 'confirmed', 'JOBY');
  assert.equal(says('auditor-change', 'Item 4.01. Engagement of New Independent Registered Public Accounting Firm.', '(b) On July 8, 2025, the Audit Committee approved the engagement of BDO USA, P.C. (“BDO”) as the Company’s independent registered public accounting firm.'), 'confirmed', 'SYBT');
  // ECHO 0001415404-26-000038: the petition is that of a subsidiary. It stays a sign; the reader of the page is told that a firm of the group may be meant.
  assert.equal(says('bankruptcy', 'Item 1.03.', 'Bankruptcy or Receivership.', 'On August 2, 2026 (the “Petition Date”), EchoStar Corporation’s (“EchoStar”) subsidiary Hughes Satellite Systems Corporation (“HSSC”) and certain of its wholly-owned subsidiaries filed voluntary petitions for reorganization under Chapter 11 of Title 11 of the United States Code.'), 'confirmed', 'ECHO');
  // GRBK 0001628280-26-028345 says "restated" and never "relied upon"; PHIN 0001968915-26-000027 names the auditor by the name of the firm alone.
  assert.equal(says('non-reliance', T402, 'As a result, the Committee concluded that its previously issued audited consolidated statements of income for the years ended December 31, 2023, 2024 and 2025 would need to be restated.'), 'confirmed', 'GRBK');
  assert.equal(says('auditor-change', T401, 'On February 12, 2026, PwC completed its procedures and the dismissal of PwC was effective thereon.', 'Through February 12, 2026, there were no “reportable events” within the meaning of Item 304(a)(1)(v) of Regulation S-K.'), 'confirmed', 'PHIN');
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
  assert.deepEqual(lose((f) => { f.rows = f.rows.filter((r) => r.ticker !== 'HUBG'); f.without.push({ ticker: 'HUBG', reason: 'not-in-sec-ticker-list' }); }), [], 'SEC ties the ticker to no firm any more');
  assert.deepEqual(lose((f, hub) => { hub.cik = '0000000007'; hub.signs = []; }), [], 'SEC ties the ticker to another firm now');
  assert.match(lossErrors({ ...file(), asOf: '2026-12-21' }, file())[0], /newer/);
  for (const broken of [null, {}, { schema: 'sec-warnings/v1' }, { ...file(), schema: 'sec-warnings/v0' }]) assert.match(lossErrors(file(), broken)[0], /not readable/);
});
