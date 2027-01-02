'use strict';
// Run standalone: node tests/official-reason-names.test.js (exit 0 green, 1 red).
// The barrier (scripts/official-export-check.js) reads the sentences "<figures> wird nicht gezeigt ..." and refuses a name it does not know. On 2026-12-28 one
// sentence of the rule for frozen OTC closes ("Börsenwert und ...") would have held back a whole day. So the sentences are taken from the code that writes them,
// never from a copy: a new sentence, a new name in an old one or a new place that builds one turns this test red before the live run stops.
process.env.W17_OFFICIAL_ONLY = '1'; process.env.RUN_DATE_UTC = '2026-12-19'; // before the rules are loaded: with the switch on some of them write other sentences
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..'), read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const { contradictions } = require('../scripts/official-export-check.js');
const { FROZEN_LABELS, frozenReason } = require('../lib/frozen-close.js');
const { priceReason } = require('../lib/official-only.js');
const { applyStalePriceGate } = require('../lib/market-cap-guard.js');
const { growthReason } = require('../lib/shown-growth-hold.js');
const { table } = require('../lib/financial-known-cases.js');

const PHRASE = / (?:wird|werden) nicht gezeigt/, said = (text, row = {}) => contradictions({ ...row, aus: [text] }, {}, []);
const unknown = (text) => said(text).filter((e) => /nobody has classed/.test(e.why)).map((e) => e.why);

// Sentences that cannot stand beside an official record, with the proof below. The barrier goes on refusing them.
const VENDOR_ONLY = ['EBITDA-Marge und Rule of 40 mit EBITDA'];
// Places that put a sentence together, or only look for one: how many lines, and which test covers what they write.
const BUILT = {
  'lib/annual-pairs.js': 7, // "...; Wachstum nicht gezeigt." goes into revGrowthReason, which the barrier holds against the growth itself
  'lib/frozen-close.js': 2, 'lib/official-only.js': 1, 'lib/official-ratios.js': 1, 'lib/shown-growth-hold.js': 2,
  'lib/refuted-figures.js': 2, 'lib/split-basis.js': 4, // tests/w17-main-20261230.test.js reads what they write
  'lib/mcap-class-sum.js': 1, // the sum of the classes of the vendor; an official market value has another source
  'scripts/feed-fill-guard.js': 2, 'scripts/official-export-check.js': 1, // both only read sentences
  'scripts/write-umsatz-vergleich-export.js': 1, // speaks of a listing that is not on a list, not of a figure
  'scripts/write-filter-universe.js': 4, // notShown, explained (reads), zeige, and the all-time high with the day of its close
};

/** Every line of code with the words, comments left out. */
function places() {
  const out = [], walk = (dir) => { for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) { const f = `${dir}/${e.name}`; if (e.isDirectory()) { if (e.name !== 'node_modules') walk(f); } else if (/\.c?js$/.test(e.name) && !/\.test\.c?js$/.test(e.name)) read(f).split(/\r?\n/).forEach((line) => { if (/ nicht gezeigt/.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line)) out.push([f, line]); }); } };
  for (const dir of ['lib', 'src', 'scripts']) walk(dir);
  return out;
}

test('every sentence written out in the code names only figures the barrier knows; every place that builds one is known', () => {
  const built = {}, fixed = [];
  for (const [file, line] of places()) {
    const whole = /(['"])((?:(?!\1).)*? (?:wird|werden) nicht gezeigt(?:(?!\1).)*)\1/.exec(line);
    if (whole && !BUILT[file] || whole && /^\s*const [A-Z_]+ = /.test(line)) fixed.push(whole[2]); else built[file] = (built[file] || 0) + 1;
  }
  assert.ok(fixed.length >= 8, `only ${fixed.length} sentences found, the search misses them`);
  const strange = fixed.filter((s) => unknown(s).length && !VENDOR_ONLY.includes(s.split(PHRASE)[0]));
  assert.deepEqual(strange, []);
  assert.deepEqual(built, BUILT, 'a new place builds such a sentence: test what it writes, then name it here');
});

test('sentences built at run time: frozen closes, holds on prices, old quotes, growth, ratios, statements of another group', () => {
  const run = { since: '2026-01-21', days: 231 }, keys = Object.keys(FROZEN_LABELS), all = [...keys.map((k) => frozenReason([k], run)), frozenReason(keys, run)];
  const price = Object.keys(eval(`(${/const PRICE_FIELDS = (\{[^}]*\})/.exec(read('lib/official-only.js'))[1]})`));
  all.push(...price.map((k) => priceReason([k])), priceReason(price), priceReason(['preisschritt']));
  all.push(...table.reviewHolds.map((h) => h.reason), ...table.quarantines.map((q) => q.reason)); assert.ok(table.reviewHolds.length > 5);
  const old = (hold, value, time) => { const s = { meta: { ticker: 'X', ...(hold && { stalePriceHold: hold }) }, marketCap: { value, regularMarketTime: time } }; applyStalePriceGate(s); return s.meta.marketCapReason; };
  const stale = [old(null, 1e9, '2026-11-02T21:00:00.000Z'), old({ priceDay: '2026-11-02' }, null), old({ priceDay: '2026-11-02' }, 1e9), old({ priceDay: 'x' }, null)];
  for (const s of stale) assert.match(s, / Der Börsenwert wird nicht gezeigt /);
  all.push(...stale);
  for (const r40 of [false, true]) all.push(growthReason({ basis: 'quarter', periodEnd: '2026-09-30', priorPeriodEnd: '2025-09-30' }, r40));
  const names = (file, pattern, least) => { const found = [...read(file).matchAll(pattern)].map((m) => m[1]); assert.ok(found.length >= least, `${file}: ${found.length} names found`); return found; };
  all.push(...names('lib/official-ratios.js', /\bput\('\w+', '([^']+)'/g, 4).map((l) => `${l} wird nicht gezeigt, weil es fehlt.`));
  all.push(...names('scripts/write-filter-universe.js', /\bzeige\('([^']+)'/g, 3).map((l) => `${l} wird nicht gezeigt, die Kursmeldung ist zu alt.`));
  const blocks = names('scripts/write-filter-universe.js', /const (?:FOREIGN|WITHDRAWN)_LABELS = (\{[^}]*\})/g, 2);
  for (const b of blocks) all.push(`${['Umsatzwachstum', ...Object.values(eval(`(${b})`))].join(', ')} werden nicht gezeigt, weil es fehlt.`);
  assert.deepEqual(all.flatMap(unknown), []);
});

test('the names lead to the right field: a value beside its own sentence is refused', () => {
  const run = { since: '2026-01-21', days: 231 }, field = (e) => e.field;
  for (const k of Object.keys(FROZEN_LABELS)) assert.deepEqual(said(frozenReason([k], run), { [k]: 1 }).map(field), [k]);
  for (const b of read('scripts/write-filter-universe.js').matchAll(/const (?:FOREIGN|WITHDRAWN)_LABELS = (\{[^}]*\})/g)) for (const [k, label] of Object.entries(eval(`(${b[1]})`))) assert.deepEqual(said(`${label} wird nicht gezeigt, weil es fehlt.`, { [k]: 1 }).map(field), [k]);
  assert.deepEqual(said(priceReason(['price12m']), { price12m: 1 }).map(field), ['price12m']);
  const s = { meta: { ticker: 'X' }, marketCap: { value: 1e9, regularMarketTime: '2026-11-02T21:00:00.000Z' } }; applyStalePriceGate(s);
  assert.deepEqual(said(s.meta.marketCapReason, { mc: 1 }).map(field), ['mc'], 'also in the second sentence of a reason');
});

test('the barrier stays strict: an unknown name is refused in every sentence, and what only the vendor says stays unknown', () => {
  for (const s of ['Zinsdeckung wird nicht gezeigt, weil es fehlt.', 'P/E und Zinsdeckung werden nicht gezeigt.', 'Die Kursmeldung ist alt. Die Zinsdeckung wird nicht gezeigt.', 'P/E wird nicht gezeigt. Zinsdeckung wird nicht gezeigt.', 'constructor wird nicht gezeigt.']) assert.equal(unknown(s).length, 1, s);
  for (const label of VENDOR_ONLY) assert.ok(unknown(`${label} ${/ und /.test(label) ? 'werden' : 'wird'} nicht gezeigt, weil es fehlt.`).length, label);
  assert.equal(table.cases.length, 0, 'a repaired vendor figure needs a case of the table, and with the switch on it has none');
  assert.match(read('scripts/write-rule40-export.js'), /ebitdaMarginReason/); assert.doesNotMatch(read('scripts/write-rule40-export.js'), /(?:\baus\.push|financialDataReasons)[^\n]*EBITDA_GRUND/, 'the EBITDA sentence has a field of its own');
});
