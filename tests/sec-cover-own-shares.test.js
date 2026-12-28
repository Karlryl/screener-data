'use strict';
// Real cover passages (fixtures, fetched 2026-12-22) against the own-shares reading; writes no files outside a temp folder.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { coverText, findCount, passageOf, ownSharesOf, applyOwnShares } = require('../lib/sec-cover-own-shares.js');
const { sizeEvidence } = require('../lib/official-size.js');

const firms = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sec-cover-own-shares/passages.json'), 'utf8'));
const read = (name) => { const firm = firms.find((f) => f.name.startsWith(name)); assert.ok(firm, 'fixture ' + name); return firm.classes.map((c) => ownSharesOf(c.passage, firm.classes).find((o) => o.class === c.class)); };
const states = (name) => read(name).map((o) => o.state + (o.number ? ':' + o.number : ''));
const one = (passage, value) => { const [o] = ownSharesOf(passage, [{ class: '', value }]); return o.state + (o.number ? ':' + o.number : ''); };
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (error) { failed++; console.error('FAIL ' + name + '\n  ' + error.message.split('\n').slice(0, 10).join('\n  ')); } };

test('included with the number, second class untouched (Accenture)', () => assert.deepEqual(states('Accenture'), ['included:81174983', 'none']));
test('treasury shares held by subsidiaries are settled by the word treasury (Lazard)', () => assert.deepEqual(states('Lazard'), ['included:12120709']));
test('included in a table cell, other class none (MakeMyTrip)', () => assert.deepEqual(states('MakeMyTrip'), ['none', 'included:1686012']));
test('excluding after the count (Comfort Systems)', () => assert.deepEqual(states('COMFORT'), ['excluded']));
test('two classes and respectively, both without the shares (Nelnet)', () => assert.deepEqual(states('NELNET'), ['excluded', 'excluded']));
test('had excluded across a semicolon; a passage cut before the words stays unclear (GigaCloud)', () => assert.deepEqual(states('GigaCloud'), ['unclear', 'excluded', 'unclear']));
test('a count that is the total with the excluded shares is not excluded (Nabors)', () => assert.deepEqual(states('NABORS'), ['unclear']));
test('shares held by a parent are not own shares (Dow)', () => assert.deepEqual(states('DOW'), ['none']));
test('a count a thousand times the printed one is not found, never none (JBS)', () => assert.deepEqual(states('JBS'), ['not-found', 'not-found']));
test('counts rounded in millions, three classes in one sentence (Alphabet)', () => assert.deepEqual(states('Alphabet'), ['none', 'none', 'none']));
test('a par value is not a share count (Agilent)', () => {
  assert.deepEqual(states('AGILENT'), ['none']);
  assert.equal(findCount('par value $5,000 per share as of October 29, 2026, page 2', 5000).length, 0);
});
test('no passage is not-found', () => { assert.equal(one(null, 5000000), 'not-found'); assert.equal(one('There were 4,000,000 shares outstanding.', 5000000), 'not-found'); });
// Constructed wordings modelled on filings seen in this run (ResMed, S&P Global, U.S. Physical Therapy, Delek).
test('"This number excludes" belongs to the sentence before it', () => assert.equal(one("At May 1 there were 5,000,000 shares outstanding. This number excludes 4,000 shares held by the registrant as treasury shares.", 5000000), 'excluded'));
test('a decimal point does not end the exclusion', () => assert.equal(one("5.0 million shares were outstanding excluding 7.2 million shares held by the Employee Benefit Trust.", 5000000), 'excluded'));
test('issued less treasury stock, and held for the account of the company', () => {
  assert.equal(one("The number of shares outstanding (issued less treasury stock) was 5,000,000.", 5000000), 'excluded');
  assert.equal(one("5,000,000 shares outstanding (excluding securities held by, or for the account of, the Company).", 5000000), 'excluded');
});
test('a passage cut off after "including" is not none, a closed parenthesis is', () => {
  assert.equal(one("There were 5,000,000 shares outstanding (including 4,000 shares held in tre", 5000000), 'unclear');
  assert.equal(one("There were 5,000,000 shares outstanding (including restricted stock), and 2 oth", 5000000), 'none');
});
// Constructed wordings below (no filing quoted): one per guard.
test('a count without thousands separators', () => assert.equal(one('As of May 1 there were 5000000 shares outstanding, including 1000 treasury shares.', 5000000), 'included:1000'));
test('mentioned but not tied', () => {
  assert.equal(one('There were 5,000,000 shares outstanding. The company holds treasury shares.', 5000000), 'unclear');
  assert.equal(one('There were 5,000,000 shares outstanding, including treasury shares.', 5000000), 'unclear');
  assert.equal(one('There were 5,000,000 shares outstanding, including 1.5 million treasury shares.', 5000000), 'unclear');
  assert.equal(one('There were 5,000,000 shares outstanding, including 2 million treasury shares.', 5000000), 'unclear');
});
test('a subsidiary, trust or plan alone settles nothing', () => {
  assert.equal(one('5,000,000 shares were outstanding, including 4,000 shares held by a subsidiary.', 5000000), 'unclear');
  assert.equal(one('5,000,000 shares were outstanding, including 4,000 shares held by an employee benefit trust.', 5000000), 'unclear');
});
test('a clause behind two counts can speak of both', () => {
  const counts = [{ class: 'A', value: 5000000 }, { class: 'B', value: 2000000 }];
  assert.deepEqual(ownSharesOf('There were 5,000,000 Class A and 2,000,000 Class B shares, including 1,000 treasury shares.', counts).map((o) => o.state), ['unclear', 'unclear']);
  assert.deepEqual(ownSharesOf('There were 5,000,000 Class A shares (including 1,000 treasury shares) and 2,000,000 Class B shares.', counts).map((o) => o.state), ['included', 'none']);
});
test('a number as large as the count is never deducted', () => assert.equal(one('5,000,000 shares, including 5,000,001 treasury shares, were outstanding.', 5000000), 'unclear'));
test('the Department of the Treasury is no own share', () => assert.equal(one('5,000,000 shares outstanding. The U.S. Department of the Treasury holds a warrant.', 5000000), 'none'));

test('cover text joins numbers split by tags and drops the hidden XBRL header', () => {
  const text = coverText('<html><ix:header>1,111,111</ix:header><p>There were <span>670,</span><ix:nonFraction>964,297</ix:nonFraction> shares<sup>1</sup></p><div style="x');
  assert.equal(text, 'There were 670,964,297 shares 1');
  assert.equal(coverText('<p>cover</p><ix:header><ix:hidden>670,964,297'), 'cover');
  assert.equal(passageOf(text, 670964297), text);
  assert.ok(passageOf('x '.repeat(2000) + '5,000,000 shares ' + 'y '.repeat(2000), 5000000).length <= 600);
});

const record = { value: 670964297 * 2 + 300673 * 3, reason: null, accn: 'a', asOf: '2026-12-03', classes: [{ class: 'A', value: 670964297, price: 2, currency: 'USD', priceDay: '2026-12-18', symbols: ['X'] }, { class: 'B', value: 300673, price: 3, currency: 'USD', priceDay: '2026-12-18', symbols: ['Y'] }] };
const own = (a, b = 'none', number) => [{ class: 'A', state: a, ...(number && { number }) }, { class: 'B', state: b }];

test('included lowers the class and recomputes the value without touching the input', () => {
  const before = JSON.stringify(record), out = applyOwnShares(record, own('included', 'none', 81174983));
  assert.equal(out.value, 589789314 * 2 + 300673 * 3);
  assert.deepEqual([out.classes[0].value, out.classes[0].printedCount, out.classes[0].ownShares], [589789314, 670964297, 81174983]);
  assert.equal(JSON.stringify(record), before);
});
test('none and excluded change nothing', () => assert.equal(applyOwnShares(record, own('excluded')), record));
test('unclear and not-found empty the value and allow no lower bound', () => {
  for (const [rows, reason] of [[own('unclear'), 'own-shares-unclear'], [own('none', 'not-found'), 'cover-passage-not-found'], [[{ class: 'A', state: 'none' }], 'cover-passage-not-found']]) {
    const out = applyOwnShares({ ...record, value: null, reason: 'class-not-listed' }, rows), evidence = sizeEvidence(out, { asOf: '2026-12-19' });
    assert.deepEqual([out.value, out.reason, evidence.marketCapLowerBound], [null, reason, null]);
    assert.equal(applyOwnShares(record, rows).value, null);
  }
});
test('the bound takes the deduction after the rounding of the printed count and shows both', () => {
  const out = applyOwnShares({ ...record, value: null, reason: 'class-not-listed', classes: [{ ...record.classes[0], classProof: 'invented' }] }, [{ class: 'A', state: 'included', number: 81174983 }]);
  const row = sizeEvidence(out, { asOf: '2026-12-19' }).marketCapLowerBound.classes[0];
  assert.deepEqual([row.printedCount, row.ownShares, row.count, row.countLow], [670964297, 81174983, 589789314, 589789313.5]);
});

test('the report takes --cover, lists the deduction and leaves an unread firm empty', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cover-report-'));
  try {
    const shares = path.join(dir, 'shares'), fsn = path.join(dir, 'fsn');
    fs.mkdirSync(shares); fs.mkdirSync(fsn);
    const listing = (ticker, cik, board) => ({ ticker, name: ticker, board, cik, accn: 'a-' + cik, value: 1e9, reason: null, classes: [{ class: '', value: 5000000, price: 200, currency: 'USD', priceDay: '2026-12-18', symbols: [ticker] }], today: 1e9 });
    const rows = [listing('CUT', '1', 'b'), listing('MISS', '2', 'b'), listing('OFF', '3', null)];
    fs.writeFileSync(path.join(shares, 'listings.json'), JSON.stringify(rows));
    fs.writeFileSync(path.join(shares, 'report.json'), JSON.stringify({ asOf: '2026-12-19', board: { listings: 2 } }));
    fs.writeFileSync(path.join(shares, 'shares.ndjson.gz'), zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join('\n')));
    fs.writeFileSync(path.join(fsn, '2026-11.json.gz'), zlib.gzipSync(JSON.stringify({ sub: [], num: [], txt: [], dim: [] })));
    fs.writeFileSync(path.join(dir, 'cover.ndjson'), JSON.stringify({ cik: '1', accn: 'a-1', url: 'u', classes: [{ class: '', value: 5000000, passage: 'There were 5,000,000 shares outstanding, including 1,000,000 treasury shares.' }] }) + '\n');
    const out = path.join(dir, 'out');
    const run = spawnSync(process.execPath, [path.join(__dirname, '../scripts/official-size-report.js'), '--shares', shares, '--fsn', fsn, '--as-of', '2026-12-19', '--floor', '900000000', '--out', out, '--cover', path.join(dir, 'cover.ndjson')], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const report = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
    assert.deepEqual(report.cover.states, { included: 1, 'not-read': 1 });
    assert.equal(report.cover.offBoardNotRead, 1);
    assert.deepEqual(report.cover.deductions[0].classes, [{ class: '', printedCount: 5000000, ownShares: 1000000, result: 4000000 }]);
    assert.deepEqual([report.cover.deductions[0].valueAfter, report.board.fullUnder, report.board.withoutAmount], [800000000, 1, 1]);
    // The daily store takes price and price day of a listing, and what is known since the day of the count, from here (W17 step 10).
    Object.assign(rows[0], { price: 200, currency: 'USD', priceDay: '2026-12-17', asOf: '2026-10-31', issueSigns: ['prospectus'] }); Object.assign(rows[1], { value: null, reason: 'corporate-action-after-count:split-in-8-K', asOf: '2026-11-02', price: 7, classes: [{ class: 'ClassOfStock=CommonClassB;', value: 10, price: 7, currency: 'EUR', priceDay: '2026-12-01', symbols: ['OTHER'] }] }); Object.assign(rows[2], { quote: { currency: 'USD', day: '2026-12-16' }, price: 9, value: null, reason: 'class-not-listed', classes: [] });
    fs.writeFileSync(path.join(shares, 'listings.json'), JSON.stringify(rows)); fs.writeFileSync(path.join(shares, 'shares.ndjson.gz'), zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join('\n'))); fs.writeFileSync(path.join(dir, 'new.json'), JSON.stringify({ 1: { result: 'no-new-shares', issues: [] } }));
    const again = spawnSync(process.execPath, [path.join(__dirname, '../scripts/official-size-report.js'), '--shares', shares, '--fsn', fsn, '--as-of', '2026-12-19', '--floor', '900000000', '--out', out, '--new-shares', path.join(dir, 'new.json')], { encoding: 'utf8' }); assert.equal(again.status, 0, again.stderr);
    const [cut, miss, off] = JSON.parse(fs.readFileSync(path.join(out, 'listings.json'), 'utf8'));
    assert.deepEqual([cut.price, miss.price, off.price], [{ value: 200, currency: 'USD', day: '2026-12-18' }, { value: 7, currency: null, day: null }, { value: 9, currency: 'USD', day: '2026-12-16' }], 'the day of its own class goes before the oldest day of the firm; another class at the same price gives neither currency nor day; a class on no cover has the day of the price store');
    assert.deepEqual([cut.sinceCount, miss.sinceCount], [{ countDay: '2026-10-31', corporateAction: null, newShares: 'no-new-shares', filings: ['prospectus'] }, { countDay: '2026-11-02', corporateAction: 'split-in-8-K', newShares: null, filings: null }]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the report takes a lower bound only where the cover of the same filing ties the count to the listed class', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cover-proof-'));
  try {
    const shares = path.join(dir, 'shares'), fsn = path.join(dir, 'fsn'), passage = 'As of October 21, 2026, there were 50,000,000 shares of Class A common stock outstanding.';
    fs.mkdirSync(shares); fs.mkdirSync(fsn);
    const row = (ticker, cik, more) => ({ ticker, name: ticker, board: 'b', cik, accn: 'a-' + cik, asOf: '2026-10-21', value: null, reason: 'other-classes-not-excluded', classes: [{ class: '', value: 50000000, asOf: '2026-10-21', decimals: 0, title: 'Class A common stock', price: 20, currency: 'USD', priceDay: '2026-12-18', symbols: [ticker] }], ...more });
    const rows = [row('PROVEN', '1'), row('OLDER', '2'), row('SPLIT', '3', { against: 'corporate-action-after-count:split-in-8-K' }), row('MORE', '4', { reason: 'corporate-action-after-count:split-in-8-K', oldCountIsLow: true }), row('HELD', '5', { reason: 'corporate-action-after-count:split-in-8-K' })];
    fs.writeFileSync(path.join(shares, 'listings.json'), JSON.stringify(rows));
    fs.writeFileSync(path.join(shares, 'report.json'), JSON.stringify({ asOf: '2026-12-19', board: { listings: 5 } }));
    fs.writeFileSync(path.join(shares, 'shares.ndjson.gz'), zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join('\n')));
    fs.writeFileSync(path.join(fsn, '2026-11.json.gz'), zlib.gzipSync(JSON.stringify({ sub: [], num: [], txt: [], dim: [] })));
    fs.writeFileSync(path.join(dir, 'cover.ndjson'), rows.map((r) => JSON.stringify({ cik: r.cik, accn: r.cik === '2' ? 'a-older' : r.accn, url: 'u', classes: [{ class: '', value: 50000000, passage }] })).join('\n') + '\n');
    const out = path.join(dir, 'out');
    const run = spawnSync(process.execPath, [path.join(__dirname, '../scripts/official-size-report.js'), '--shares', shares, '--fsn', fsn, '--as-of', '2026-12-19', '--floor', '800000000', '--out', out, '--cover', path.join(dir, 'cover.ndjson')], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const by = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(out, 'listings.json'), 'utf8')).map((r) => [r.ticker, [r.evidence.marketCap.value, r.evidence.marketCapLowerBound && Math.round(r.evidence.marketCapLowerBound.value), r.evidence.lowerBoundReason ?? null]]));
    assert.deepEqual(by, { PROVEN: [null, 999999990, null], OLDER: [null, null, 'cover-passage-not-found'], SPLIT: [null, null, 'corporate-action-after-count:split-in-8-K'], MORE: [null, 999999990, null], HELD: [null, null, 'corporate-action-after-count:split-in-8-K'] });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

console.log(passed + ' passed, ' + failed + ' failed');
process.exitCode = failed ? 1 : 0;
