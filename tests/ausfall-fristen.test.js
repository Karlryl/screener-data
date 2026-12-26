'use strict';
// Core rule 33 (22.12.2026): the end of a dated canary tolerance is named from three days before on, in the run status and in
// a line of its own for the daily check on the PC.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const lib = require('../lib/ausfall-fristen.js');
const { AUSFAELLE, abbruchFristen } = lib;
const canary = require('./yahoo-schema-canary.js');
const { run } = require('../scripts/tageslauf-erwartungen.js');

const EINE = { a: { feld: 'Testwerte', bis: '2027-01-05' } };

test('all-clear until four days before, named from three days before on, and after the deadline', () => {
  assert.deepEqual(abbruchFristen('2027-01-01', undefined, EINE), { nah: [], zeilen: ['Abbruchfristen: keine in den nächsten 3 Tagen (nächste 05.01.2027).'] });
  for (const [day, wann, satz] of [['2027-01-02', 'in 3 Tagen', 'Danach bricht'], ['2027-01-04', 'in 1 Tag', 'Danach bricht'], ['2027-01-05', 'heute', 'Danach bricht'],
    ['2027-01-06', 'seit 1 Tag überschritten', 'Der Datenlauf bricht ab'], ['2027-01-08', 'seit 3 Tagen überschritten', 'Der Datenlauf bricht ab']]) {
    const { nah, zeilen } = abbruchFristen(day, undefined, EINE);
    assert.equal(nah.length, 1); assert.deepEqual(zeilen, nah);
    assert.ok(nah[0].startsWith(`Abbruchfrist 05.01.2027 (${wann}): ${satz}`), nah[0]);
  }
});
test('across a clock change and a year end the days are calendar days', () => {
  assert.match(abbruchFristen('2027-03-26', 3, { a: { feld: 'x', bis: '2027-03-29' } }).nah[0], /\(in 3 Tagen\)/);
  assert.match(abbruchFristen('2026-12-31', 3, { a: { feld: 'x', bis: '2027-01-01' } }).nah[0], /\(in 1 Tag\)/);
});
test('a day or deadline that is no calendar day throws, never an all-clear', () => {
  for (const bad of ['', undefined, '2027-02-30', '05.01.2027']) assert.throws(() => abbruchFristen(bad, 3, EINE), /kein Kalendertag/);
  assert.throws(() => abbruchFristen('2026-12-01', 3, { a: { feld: 'x', bis: '2027-01-32' } }), /kein Kalendertag/);
});
test('the canary judges by the same dates and prints them as warnings of the run, also when they are unreadable', () => {
  assert.equal(canary.SHARES_OUTAGE_WARN_UNTIL, AUSFAELLE.aktien.bis);
  assert.equal(canary.REVENUE_OUTAGE_WARN_UNTIL, AUSFAELLE.umsatz.bis);
  const out = [], warn = console.warn;
  console.warn = s => out.push(s);
  try { canary.meldeFristen('2026-12-23'); assert.equal(out.length, 0); canary.meldeFristen('2027-01-05'); canary.meldeFristen('kein Tag'); } finally { console.warn = warn; }
  assert.equal(out.length, Object.values(AUSFAELLE).length + 1);
  for (const z of out.slice(0, -1)) assert.match(z, /^::warning title=Frist Yahoo-Ausfall::Abbruchfrist \d{2}\.\d{2}\.\d{4} \(/);
  assert.match(out.at(-1), /nicht prüfbar .*keine Entwarnung/);
  // Wiring: run() names the deadlines before the first probe.
  assert.match(fs.readFileSync(path.join(__dirname, 'yahoo-schema-canary.js'), 'utf8'), /async function run\(\) \{\r?\n {2}meldeFristen\(\);\r?\n/);
});
test('the daily check prints the deadline: export standing still, export not loadable, no filter feed, Berlin day', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ausfall-fristen-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ generated_at: '2026-12-19T09:01:25Z', branches: [{ branch: 'x' }] }));
  const erw = path.join(dir, 'erw.json');
  fs.writeFileSync(erw, JSON.stringify([{ id: 'spaeter', pr: 1, gueltigAb: '2027-06-01', ticker: 'AAA', board: 'filter/universum', op: 'absent', grund: 'Test' }]));
  const go = (datum, over = {}) => run({ exportBase: dir, erwartungen: erw, datum, tabelle: {}, ...over });
  const fristen = r => r.lines.filter(l => l.startsWith('Abbruchfrist'));
  // No filter/universum.json here: the hand-table deadlines are "nicht prüfbar", the stop deadlines are named all the same.
  assert.equal(fristen(await go('2027-01-05')).length, 2);
  assert.match(fristen(await go('2026-12-23')).join(), /^Abbruchfristen: keine/);
  assert.match((await go('2027-02-30')).lines.join('\n'), /Abbruchfristen sind nicht prüfbar/);
  // 23:30 UTC on 01.01. is 02.01. in Berlin, three days before.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T23:30:00Z') });
  const live = fristen(await go(undefined));
  assert.equal(live.length, 2); assert.match(live[0], /\(in 3 Tagen\)/);
  for (const over of [{ exportBase: path.join(dir, 'fehlt') }, { erwartungen: path.join(dir, 'fehlt.json') }]) {
    const r = await go(undefined, over);
    assert.equal(r.code, 2); assert.equal(fristen(r).length, 2);
  }
});
