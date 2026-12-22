'use strict';
// Core rule 33 (22.12.2026): the end of a dated canary tolerance is named from three days before on, in the run status and in
// the line the daily chain check on the PC reads.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AUSFAELLE, ausfallFristZeilen } = require('../lib/ausfall-fristen.js');
const canary = require('./yahoo-schema-canary.js');
const { run } = require('../scripts/tageslauf-erwartungen.js');

const EINE = { a: { feld: 'Testwerte', bis: '2027-01-05' } };

test('silent until four days before, named from three days before on, and after the deadline', () => {
  assert.deepEqual(ausfallFristZeilen('2027-01-01', undefined, EINE), []);
  for (const [day, wann] of [['2027-01-02', 'in 3 Tagen'], ['2027-01-04', 'in 1 Tag'], ['2027-01-05', 'heute'], ['2027-01-06', 'seit 1 Tag überschritten'], ['2027-01-08', 'seit 3 Tagen überschritten']]) {
    const [z, ...rest] = ausfallFristZeilen(day, undefined, EINE);
    assert.equal(rest.length, 0);
    assert.ok(z.startsWith(`Frist 05.01.2027 (${wann}): `), z);
  }
});
test('across a clock change and a year end the days are calendar days', () => {
  assert.match(ausfallFristZeilen('2027-03-26', 3, { a: { feld: 'x', bis: '2027-03-29' } })[0], /\(in 3 Tagen\)/);
  assert.match(ausfallFristZeilen('2026-12-31', 3, { a: { feld: 'x', bis: '2027-01-01' } })[0], /\(in 1 Tag\)/);
});
test('a day or deadline that is no calendar day throws, never an all-clear', () => {
  for (const bad of ['', undefined, '2027-02-30', '05.01.2027']) assert.throws(() => ausfallFristZeilen(bad, 3, EINE), /kein Kalendertag/);
  assert.throws(() => ausfallFristZeilen('2027-01-05', 3, { a: { feld: 'x', bis: '2027-13-01' } }), /kein Kalendertag/);
});
test('the canary judges by the same dates and prints them as warnings of the run', () => {
  assert.equal(canary.SHARES_OUTAGE_WARN_UNTIL, AUSFAELLE.aktien.bis);
  assert.equal(canary.REVENUE_OUTAGE_WARN_UNTIL, AUSFAELLE.umsatz.bis);
  const out = [], warn = console.warn;
  console.warn = s => out.push(s);
  try { canary.meldeFristen(AUSFAELLE.aktien.bis); canary.meldeFristen('2026-12-23'); } finally { console.warn = warn; }
  assert.equal(out.length, Object.values(AUSFAELLE).filter(a => a.bis <= AUSFAELLE.aktien.bis).length);
  for (const z of out) assert.match(z, /^::warning title=Frist Yahoo-Ausfall::Frist \d{2}\.\d{2}\.\d{4} \(/);
  // Wiring: run() names the deadlines before the first probe.
  assert.match(fs.readFileSync(path.join(__dirname, 'yahoo-schema-canary.js'), 'utf8'), /async function run\(\) \{\r?\n {2}meldeFristen\(\);\r?\n/);
});
test('the daily check prints the deadline although the export stands still at an older day', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ausfall-fristen-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'filter'));
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ generated_at: '2026-12-19T09:01:25Z', branches: [{ branch: 'x' }] }));
  fs.writeFileSync(path.join(dir, 'filter', 'universum.json'), JSON.stringify({ rows: [] }));
  const erw = path.join(dir, 'erw.json'); fs.writeFileSync(erw, JSON.stringify([{ id: 'spaeter', pr: 1, gueltigAb: '2027-06-01', ticker: 'AAA', board: 'filter/universum', op: 'absent', grund: 'Test' }]));
  const frist = r => r.lines.filter(l => l.startsWith('Frist ') && l.includes('Yahoo'));
  const go = datum => run({ exportBase: dir, erwartungen: erw, datum, tabelle: {} });
  assert.equal(frist(await go('2027-01-05')).length, 2);
  assert.equal(frist(await go('2026-12-23')).length, 0);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-03T07:00:00Z') });
  const live = frist(await go(undefined));
  assert.equal(live.length, 2); assert.match(live[0], /\(in 2 Tagen\)/);
});
