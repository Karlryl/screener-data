'use strict';
// Daily-run expectations checker on temp fixture exports only; no live file is read or written.
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawnSync } = require('child_process');
const { run, validate, loadErwartungen } = require('../scripts/tageslauf-erwartungen.js');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'tageslauf-erwartungen.js');
const DAY = '2026-10-24';
let passed = 0;

const row = (ticker, rank, extra = {}) => ({ ticker, name: ticker + ' AG', rank, rankGrund: rank === null ? 'dupIssuer' : null,
  track: 'profitable', score: 50, marketCap: 2e9, mcapBand: 'large', financialDataReasons: ['Quartalswert fehlt: Ende 31.03.2025.'], ...extra });

/** Fixture export: index.json, one full board, one second board (for "any"), and a null-dropping filter feed. */
function exportTree(generatedAt = DAY + 'T08:43:33.489Z') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tageslauf-erw-'));
  const write = (rel, obj) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), JSON.stringify(obj)); };
  write('index.json', { schema: 'findash-export/v1', generated_at: generatedAt, branches: ['energy', 'utilities'] });
  write('full/energy.json', { schema: 'findash-export/v1', profitable: [row('AAA', 7, { zero: 0 }), row('LEG.SW', null), row('DUP', 3, { revGrowthYoYPct: 23.2 }), row('NORG', 5, { rankGrund: undefined })],
    unprofitable: [row('BBB', 12, { track: 'unprofitable', name: 'Same Name AG' }), row('CCC', 40, { track: 'unprofitable', name: 'Same Name AG' })] });
  write('full/utilities.json', { schema: 'findash-export/v1', profitable: [row('DUP', 9)], unprofitable: [] });
  write('filter/universum.json', { schema: 'findash-export/v1', rows: [
    { t: 'AAA', mc: 2e9, rk: 7, aus: ['gm-implausible'] }, { t: 'NOMC', aus: ['gm-implausible', 'dup-issuer'] }, { t: 'ZZZ', aus: [] }] });
  return root;
}
let n = 0;
const e = (fields) => ({ id: 'e' + (++n), pr: 99, gueltigAb: DAY, grund: 'Testgrund.', board: 'full/energy', ...fields });
function erwFile(list) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tageslauf-erw-list-')), 'erwartungen.json');
  fs.writeFileSync(file, JSON.stringify(list));
  return file;
}
const verdicts = async (list, exportBase, datum) => {
  const r = await run({ exportBase: exportBase || exportTree(), erwartungen: erwFile(list), datum });
  return { ...r, u: r.report ? r.report.ergebnisse.map(x => x.urteil) : null };
};
const cli = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

const cases = [];
const test = (name, fn) => cases.push([name, fn]);

test('every op holds on matching data', async () => {
  const list = [
    e({ ticker: 'AAA', feld: 'marketCap', op: 'between', min: 1e9, max: 3e9 }),
    e({ ticker: 'AAA', feld: 'mcapBand', op: 'eq', wert: 'large' }),
    e({ ticker: 'AAA', feld: 'score', op: 'eq', wert: 50.4, toleranz: 0.5 }),
    e({ ticker: 'LEG.SW', feld: 'rank', op: 'null' }),
    e({ ticker: 'AAA', feld: 'rank', op: 'notNull' }),
    e({ ticker: 'GONE', op: 'absent' }),
    e({ ticker: 'AAA', op: 'present' }),
    e({ ticker: 'AAA', feld: 'financialDataReasons', op: 'contains', wert: 'Quartalswert' }),
    e({ ticker: 'AAA', feld: 'financialDataReasons', op: 'contains', muster: 'Ende \\d{2}\\.\\d{2}\\.\\d{4}' }),
    e({ ticker: 'AAA', feld: 'name', op: 'contains', wert: 'AAA' }),
  ];
  const r = await verdicts(list);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(r.u, Array(list.length).fill('erfüllt'));
  assert.match(r.lines[0], /^10 von 10 Erwartungen erfüllt, 0 nicht erfüllt, 0 nicht messbar, 0 abgelaufen; 0 noch nicht fällig/);
});

test('every op fails on contradicting data, exit 1', async () => {
  const list = [
    e({ ticker: 'AAA', feld: 'marketCap', op: 'between', min: 3e9, max: 4e9 }),
    e({ ticker: 'LEG.SW', feld: 'rank', op: 'between', min: 0, max: 100 }), // null is never inside a range
    e({ ticker: 'AAA', feld: 'mcapBand', op: 'eq', wert: 'mega' }),
    e({ ticker: 'AAA', feld: 'score', op: 'eq', wert: 51, toleranz: 0.5 }),
    e({ ticker: 'AAA', feld: 'rank', op: 'null' }),
    e({ ticker: 'LEG.SW', feld: 'rank', op: 'notNull' }),
    e({ ticker: 'AAA', op: 'absent' }),
    e({ ticker: 'GONE', op: 'present' }),
    e({ ticker: 'AAA', feld: 'financialDataReasons', op: 'contains', wert: 'Primärquelle' }),
    e({ ticker: 'AAA', feld: 'financialDataReasons', op: 'contains', muster: '\\d{2}\\.\\d{2}\\.19\\d{2}' }),
    e({ ticker: 'GONE', feld: 'rank', op: 'null' }), // a missing row is not an empty field
    e({ ticker: 'AAA', feld: 'zero', op: 'null' }), // 0 is a value, never null (T2)
  ];
  const r = await verdicts(list);
  assert.equal(r.code, 1);
  assert.deepEqual(r.u, Array(list.length).fill('nicht erfüllt'));
  assert.match(r.lines[0], /^0 von 12 Erwartungen erfüllt, 12 nicht erfüllt/);
});

test('selectors: name, track, "any" needs exactly one row', async () => {
  const r = await verdicts([
    e({ name: 'Same Name AG', track: 'unprofitable', feld: 'rank', op: 'between', min: 1, max: 100 }), // two rows -> fail
    e({ name: 'Same Name AG', track: 'profitable', feld: 'rank', op: 'notNull' }), // no row on this track -> fail
    e({ ticker: 'BBB', track: 'unprofitable', feld: 'rank', op: 'eq', wert: 12 }),
    e({ ticker: 'AAA', board: 'any', feld: 'rank', op: 'eq', wert: 7 }),
    e({ ticker: 'DUP', board: 'any', feld: 'rank', op: 'notNull' }), // ranked on two boards -> fail
    e({ ticker: 'DUP', board: 'any', op: 'present' }),
    e({ ticker: 'BBB', track: 'profitable', feld: 'rank', op: 'eq', wert: 12 }), // only the track differs -> fail
  ]);
  assert.deepEqual(r.u, ['nicht erfüllt', 'nicht erfüllt', 'erfüllt', 'erfüllt', 'nicht erfüllt', 'erfüllt', 'nicht erfüllt']);
  assert.ok(r.lines.some(l => l.includes('2 Zeilen statt einer')), r.lines.join('\n'));
});

test('nicht messbar: missing board field is reported, never erfüllt; filter feed absent key = null only for a known key', async () => {
  const r = await verdicts([
    e({ ticker: 'AAA', feld: 'g31Hinweis', op: 'null' }),
    e({ ticker: 'AAA', feld: 'fieldStatus.marketCap.presence', op: 'eq', wert: 'present' }),
    e({ ticker: 'NOMC', board: 'filter/universum', feld: 'mc', op: 'null' }),
    e({ ticker: 'NOMC', board: 'filter/universum', feld: 'rk', op: 'null' }),
    e({ ticker: 'NOMC', board: 'filter/universum', feld: 'mcTypo', op: 'null' }),
    e({ zaehle: 'gm-implausible', board: 'filter/universum', feld: 'aus', op: 'eq', wert: 2 }),
    e({ zaehle: 'x', board: 'filter/universum', feld: 'ausTypo', op: 'eq', wert: 0 }),
  ]);
  assert.deepEqual(r.u, ['nicht messbar', 'nicht messbar', 'erfüllt', 'erfüllt', 'nicht messbar', 'erfüllt', 'nicht messbar']);
  assert.equal(r.code, 1, 'nicht messbar alone must not exit 0');
  assert.match(r.lines[0], /^3 von 7 Erwartungen erfüllt, 0 nicht erfüllt, 4 nicht messbar/);
  assert.ok(r.lines.some(l => l.includes('Feld g31Hinweis fehlt')));
});

test('fcfMarginPct on a board: null where the row names fcfMarginReason instead, a value next to the reason fails, neither key stays nicht messbar', async () => {
  const root = exportTree(), file = path.join(root, 'full', 'energy.json'), board = JSON.parse(fs.readFileSync(file, 'utf8'));
  const [held, both, bare] = board.profitable;
  held.fcfMarginReason = 'implausible'; both.fcfMarginReason = 'implausible'; both.fcfMarginPct = 7.4; delete bare.fcfMarginPct; delete bare.fcfMarginReason;
  fs.writeFileSync(file, JSON.stringify(board));
  const r = await verdicts([held, both, bare].map(x => e({ ticker: x.ticker, board: 'full/energy', feld: 'fcfMarginPct', op: 'null' })), root);
  assert.deepEqual(r.u, ['erfüllt', 'nicht erfüllt', 'nicht messbar']);
});

test('filter/bewertung drops null keys too: absent = null for a known key, a mistyped key stays nicht messbar', async () => {
  const root = exportTree(), board = 'filter/bewertung', q4 = [{ q: '2026-09-30', eps: 192.76 }];
  fs.writeFileSync(path.join(root, 'filter', 'bewertung.json'), JSON.stringify({ schema: 'findash-export/v1', rows: [{ t: 'AAA', ep: 5, q4 }, { t: 'NOQ4', ep: 4 }] }));
  const emptyOrGone = (ticker, gruppe) => [e({ ticker, board, feld: 'q4', op: 'null', gruppe }), e({ ticker, board, op: 'absent', gruppe })];
  const r = await verdicts([
    e({ ticker: 'NOQ4', board, feld: 'q4', op: 'null' }),
    e({ ticker: 'AAA', board, feld: 'q4', op: 'null' }),
    e({ ticker: 'NOQ4', board, feld: 'q4Typo', op: 'null' }),
    e({ ticker: 'NOQ4', board, feld: 'q4.0.eps', op: 'null' }),
    ...emptyOrGone('NOQ4', 'empty'), ...emptyOrGone('GONE', 'row gone'), ...emptyOrGone('AAA', 'shown'),
  ], root);
  assert.deepEqual(r.u, ['erfüllt', 'nicht erfüllt', 'nicht messbar', 'nicht messbar', 'erfüllt', 'erfüllt', 'nicht erfüllt']);
  assert.equal(r.code, 1);
});

test('zaehle: a text counts as a fragment of the row text or of any list element, an exact text still counts, numbers stay exact', async () => {
  const root = exportTree();
  const sentence = 'Wert gesperrt, weil der Schlusskurs seit dem 01.12.2026 unverändert ist (5 Handelstage).';
  fs.writeFileSync(path.join(root, 'filter', 'universum.json'), JSON.stringify({ schema: 'findash-export/v1', rows: [
    { t: 'A', rk: 1, aus: [sentence] }, { t: 'B', rk: 1, aus: sentence }, { t: 'C', rk: 2, aus: ['gm-implausible', 'anderer Grund'] }, { t: 'D', rk: 1, aus: [] }] }));
  const z = (zaehle, feld = 'aus') => e({ zaehle, board: 'filter/universum', feld, op: 'eq', wert: 0 });
  const r = await verdicts([z('weil der Schlusskurs seit dem'), z(sentence), z('gm-implausible'), z('Grund'), z('nicht vorhanden'), z(1, 'rk'), z(3, 'rk')], root);
  assert.deepEqual(r.report.ergebnisse.map(x => x.teile[0].gemessen), [2, 2, 1, 1, 0, 3, 0]);
});

test('gruppe: one erfüllt member is enough, otherwise the group fails as one expectation', async () => {
  const r = await verdicts([
    e({ gruppe: 'g1', ticker: 'LEG.SW', feld: 'rankGrund', op: 'eq', wert: 'dupIssuer' }),
    e({ gruppe: 'g1', ticker: 'LEG.SW', feld: 'rank', op: 'between', min: 1, max: 10 }),
    e({ gruppe: 'g2', ticker: 'AAA', feld: 'rank', op: 'null' }),
    e({ gruppe: 'g2', ticker: 'AAA', feld: 'rank', op: 'between', min: 100, max: 200 }),
  ]);
  assert.deepEqual(r.u, ['erfüllt', 'nicht erfüllt']);
  assert.match(r.lines[0], /^1 von 2 Erwartungen erfüllt/);
  assert.ok(r.lines.some(l => / oder /.test(l)));
});

test('abgelaufen is never failed; gueltigAb in the future is skipped and listed', async () => {
  const r = await verdicts([
    e({ id: 'alt', ticker: 'AAA', feld: 'rank', op: 'null', gueltigAb: '2026-10-01', gueltigBis: '2026-10-23' }),
    e({ id: 'heute', ticker: 'AAA', feld: 'rank', op: 'eq', wert: 7, gueltigBis: DAY }),
    e({ id: 'morgen', ticker: 'GONE', feld: 'rank', op: 'notNull', gueltigAb: '2026-10-25' }),
  ]);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(r.u, ['abgelaufen', 'erfüllt']);
  assert.match(r.lines[0], /^1 von 2 Erwartungen erfüllt, 0 nicht erfüllt, 0 nicht messbar, 1 abgelaufen; 1 noch nicht fällig/);
  assert.ok(r.lines.includes('Noch nicht fällig: morgen (ab 2026-10-25)'));
  assert.deepEqual(r.report.nochNichtFaellig, ['morgen']);
  // An expired member never decides a group: the live member's verdict counts.
  const expired = { feld: 'rank', op: 'between', min: 100, max: 200, gueltigAb: '2026-10-01', gueltigBis: '2026-10-23' };
  const nm = await verdicts([ // live member not measurable (NORG carries no rankGrund key)
    e({ gruppe: 'g', ticker: 'NORG', feld: 'rankGrund', op: 'eq', wert: 'zuWenigBelegteAchsen' }),
    e({ gruppe: 'g', ticker: 'NORG', ...expired }),
  ]);
  assert.deepEqual(nm.u, ['nicht messbar']);
  assert.equal(nm.code, 1);
  const wrong = await verdicts([ // live member with a wrong rankGrund (dupIssuer)
    e({ gruppe: 'g', ticker: 'LEG.SW', feld: 'rankGrund', op: 'eq', wert: 'zuWenigBelegteAchsen' }),
    e({ gruppe: 'g', ticker: 'LEG.SW', ...expired }),
  ]);
  assert.deepEqual(wrong.u, ['nicht erfüllt']);
  assert.equal(wrong.code, 1);
  const allExpired = await verdicts([
    e({ gruppe: 'g', ticker: 'LEG.SW', feld: 'rankGrund', op: 'eq', wert: 'zuWenigBelegteAchsen', gueltigAb: '2026-10-01', gueltigBis: '2026-10-23' }),
    e({ gruppe: 'g', ticker: 'LEG.SW', ...expired }),
  ]);
  assert.deepEqual(allExpired.u, ['abgelaufen']);
  assert.equal(allExpired.code, 0);
});

test('between is inclusive at both ends', async () => {
  const r = await verdicts([ // AAA rank 7
    e({ ticker: 'AAA', feld: 'rank', op: 'between', min: 7, max: 10 }),
    e({ ticker: 'AAA', feld: 'rank', op: 'between', min: 1, max: 7 }),
    e({ ticker: 'AAA', feld: 'rank', op: 'between', min: 8, max: 10 }),
    e({ ticker: 'AAA', feld: 'rank', op: 'between', min: 1, max: 6 }),
  ]);
  assert.deepEqual(r.u, ['erfüllt', 'erfüllt', 'nicht erfüllt', 'nicht erfüllt']);
});

test('nothing due: a prominent first line says it is no check result, exit 0', async () => {
  const r = await verdicts([e({ ticker: 'AAA', op: 'present', gueltigAb: '2026-10-25' })]);
  assert.equal(r.code, 0);
  assert.equal(r.lines[0], 'Hinweis: Export vom 2026-10-24, keine Erwartung fällig; das ist kein Prüfergebnis.');
  assert.match(r.lines[1], /^0 von 0 Erwartungen erfüllt/);
  const due = await verdicts([e({ ticker: 'AAA', op: 'present' })]);
  assert.ok(!due.lines.some(l => l.startsWith('Hinweis:')), due.lines.join('\n'));
});

test('every due entry abgelaufen: the same kind of first line says it is no check result, exit 0', async () => {
  const old = { gueltigAb: '2026-10-01', gueltigBis: '2026-10-23' };
  const r = await verdicts([e({ ticker: 'AAA', op: 'present', ...old }), e({ ticker: 'GONE', op: 'present', ...old })]);
  assert.equal(r.code, 0);
  assert.deepEqual(r.u, ['abgelaufen', 'abgelaufen']);
  assert.equal(r.lines[0], 'Hinweis: Export vom 2026-10-24, alle fälligen Erwartungen sind abgelaufen; das ist kein Prüfergebnis.');
  assert.match(r.lines[1], /^0 von 2 Erwartungen erfüllt, 0 nicht erfüllt, 0 nicht messbar, 2 abgelaufen/);
  const mixed = await verdicts([e({ ticker: 'AAA', op: 'present', ...old }), e({ ticker: 'AAA', op: 'present' })]);
  assert.ok(!mixed.lines.some(l => l.startsWith('Hinweis:')), mixed.lines.join('\n'));
});

test('Erwartung column: German label with the raw field name, unknown fields raw, market caps in USD', async () => {
  const r = await verdicts([
    e({ ticker: 'AAA', feld: 'marketCap', op: 'between', min: 1e9, max: 3e9 }),
    e({ ticker: 'AAA', feld: 'rank', op: 'eq', wert: 7 }),
    e({ ticker: 'AAA', feld: 'score', op: 'eq', wert: 50.4, toleranz: 0.5 }),
    e({ ticker: 'AAA', feld: 'mcapBand', op: 'eq', wert: 'large' }),
    e({ ticker: 'LEG.SW', feld: 'rankGrund', op: 'eq', wert: 'dupIssuer' }),
    e({ ticker: 'AAA', feld: 'revGrowthYoYPct', op: 'notNull' }),
    e({ ticker: 'NOMC', board: 'filter/universum', feld: 'mc', op: 'null' }),
    e({ ticker: 'AAA', board: 'filter/universum', feld: 'rk', op: 'eq', wert: 7 }),
    e({ ticker: 'GONE', op: 'absent' }),
    e({ ticker: 'AAA', op: 'present' }),
    e({ ticker: 'AAA', feld: 'name', op: 'contains', wert: 'AAA' }),
    e({ zaehle: 'gm-implausible', board: 'filter/universum', feld: 'aus', op: 'eq', wert: 2 }),
  ]);
  const rows = r.lines.filter(l => l.startsWith('| PR 99: '));
  assert.deepEqual(rows.map(l => l.split(' | ').slice(0, 2).join(' | ')), [
    '| PR 99: AAA · Energie · Börsenwert (marketCap) zwischen 1 Mrd. USD und 3 Mrd. USD | 2 Mrd. USD',
    '| PR 99: AAA · Energie · Rang (rank) = 7 | 7',
    '| PR 99: AAA · Energie · Score (score) = 50,4 ± 0,5 | 50',
    '| PR 99: AAA · Energie · Größenband (mcapBand) = large | large',
    '| PR 99: LEG.SW · Energie · Rang-Grund (rankGrund) = dupIssuer | dupIssuer',
    '| PR 99: AAA · Energie · Umsatzwachstum zum Vorjahr (revGrowthYoYPct) belegt | Feld revGrowthYoYPct fehlt',
    '| PR 99: NOMC · Filter-Universum · Börsenwert (mc) leer | leer',
    '| PR 99: AAA · Filter-Universum · Rang (rk) = 7 | 7',
    '| PR 99: GONE · Energie · Zeile fehlt | keine Zeile',
    '| PR 99: AAA · Energie · Zeile vorhanden | 1 Zeile(n)',
    '| PR 99: AAA · Energie · name enthält „AAA“ | AAA AG',
    '| PR 99: Zeilen mit Ausschluss- oder Warncode (aus) enthält „gm-implausible“ · Filter-Universum · Anzahl = 2 | 2',
  ]);
});

test('Erwartung column: every board kind and track in German, unknown boards raw, growth in percent', async () => {
  const r = await verdicts([
    e({ ticker: 'BBB', track: 'unprofitable', feld: 'rank', op: 'eq', wert: 12 }),
    e({ ticker: 'AAA', track: 'profitable', op: 'present' }),
    e({ ticker: 'DUP', board: 'any', op: 'present' }),
    e({ ticker: 'AAA', board: 'quality/materials', op: 'present' }),
    e({ ticker: 'AAA', board: 'rule40/overview', op: 'present' }),
    e({ ticker: 'AAA', board: 'survival', op: 'present' }),
    e({ ticker: 'AAA', board: 'smallcap/energy', op: 'present' }),
    e({ ticker: 'DUP', feld: 'revGrowthYoYPct', op: 'between', min: 20, max: 26 }),
  ]);
  const rows = r.lines.filter(l => l.startsWith('| PR 99: '));
  assert.deepEqual(rows.map(l => l.split(' | ')[0]), [
    '| PR 99: BBB · Energie nicht profitabel · Rang (rank) = 12',
    '| PR 99: AAA · Energie profitabel · Zeile vorhanden',
    '| PR 99: DUP · alle Vollboards · Zeile vorhanden',
    '| PR 99: AAA · Qualität Rohstoffe · Zeile vorhanden',
    '| PR 99: AAA · Rule of 40 · Zeile vorhanden',
    '| PR 99: AAA · Überleben · Zeile vorhanden',
    '| PR 99: AAA · smallcap/energy · Zeile vorhanden',
    '| PR 99: DUP · Energie · Umsatzwachstum zum Vorjahr (revGrowthYoYPct) zwischen 20 % und 26 %',
  ]);
  assert.equal(rows[7].split(' | ')[1], '23,2 %');
});

test('Erwartung column: every field the committed file checks today has a German label', async () => {
  const fields = { r40Ebitda: 'Rule-of-40-Wert mit EBITDA', financialDataReasons: 'Datenhinweise', revGrowthBasis: 'Basis des Umsatzwachstums',
    revGrowthPeriodEnd: 'Periodenende des Umsatzwachstums', revGrowthReason: 'Grund für leeres Umsatzwachstum',
    'g31Hinweis.code': 'Prüfhinweis zum Umsatzwachstum', 'ffoReason.code': 'Grund für leere FFO-Näherung' };
  const r = await verdicts(Object.keys(fields).map(feld => e({ ticker: 'AAA', feld, op: 'notNull' })));
  const rows = r.lines.filter(l => l.startsWith('| PR 99: '));
  assert.deepEqual(rows.map(l => l.split(' | ')[0]), Object.entries(fields).map(([k, v]) => `| PR 99: AAA · Energie · ${v} (${k}) belegt`));
});

test('tolerance rule: the script adds no slack, just outside the stated range or an exact eq fails', async () => {
  const r = await verdicts([ // AAA rank 7, score 50, marketCap 2e9
    e({ ticker: 'AAA', feld: 'rank', op: 'between', min: 7.01, max: 10 }),
    e({ ticker: 'AAA', feld: 'rank', op: 'between', min: 1, max: 6.99 }),
    e({ ticker: 'AAA', feld: 'marketCap', op: 'between', min: 2000000001, max: 3e9 }),
    e({ ticker: 'AAA', feld: 'score', op: 'eq', wert: 50.01 }),
  ]);
  assert.deepEqual(r.u, Array(4).fill('nicht erfüllt'));
  assert.equal(r.code, 1);
});

test('due date is the export data day (Berlin date of generated_at); --datum only overrides it', async () => {
  const list = [e({ id: 'heute', ticker: 'AAA', op: 'present' }), e({ id: 'morgen', ticker: 'AAA', op: 'present', gueltigAb: '2026-10-25' })];
  let r = await verdicts(list); // export of 24.10. 10:43 Berlin: 25.10. entry not due, whatever the clock says
  assert.deepEqual(r.report.nochNichtFaellig, ['morgen']);
  assert.equal(r.report.datentag, DAY);
  r = await verdicts(list, exportTree('2026-10-24T22:30:00Z')); // 00:30 Berlin on 25.10.
  assert.deepEqual(r.report.nochNichtFaellig, []);
  assert.equal(r.report.datentag, '2026-10-25');
  r = await verdicts(list, undefined, '2026-10-25');
  assert.deepEqual(r.report.nochNichtFaellig, []);
  assert.match(r.lines[0], /Datentag 2026-10-24, geprüft wie am 2026-10-25 per --datum\)\.$/);
});

test('a count with an unknown value is nicht messbar unless the entry names the field optional (P282)', async () => {
  // Fixture full/energy: every row carries rank, g31Hinweis on none. Count over a field present on part of the rows.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erw-count-'));
  fs.mkdirSync(path.join(dir, 'full'));
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ generated_at: '2026-10-30T10:00:00Z', branches: ['energy'] }));
  fs.writeFileSync(path.join(dir, 'full', 'energy.json'), JSON.stringify({ profitable: [{ ticker: 'A', marker: false }, { ticker: 'B' }], unprofitable: [] }));
  const list = path.join(dir, 'e.json');
  const check = async entry => {
    fs.writeFileSync(list, JSON.stringify([{ id: 'c', pr: 1, gueltigAb: '2026-10-01', grund: 'g', board: 'full/energy', feld: 'marker', zaehle: true, op: 'eq', wert: 0, ...entry }]));
    const r = await run({ exportBase: dir, erwartungen: list });
    return { code: r.code, urteil: r.report?.ergebnisse[0].urteil, gemessen: r.report?.ergebnisse[0].teile[0].gemessen, lines: r.lines };
  };
  const strict = await check({});
  assert.equal(strict.urteil, 'nicht messbar', 'Codex P282: one known and one unknown value must not read as 0 of 1');
  assert.equal(strict.code, 1);
  assert.equal(strict.gemessen, 'Feld marker fehlt an 1 von 2 Zeilen');
  const optional = await check({ optional: true });
  assert.equal(optional.urteil, 'erfüllt');
  assert.equal(optional.gemessen, 0);
  const gone = await check({ optional: true, feld: 'markerTypo' });
  assert.equal(gone.urteil, 'nicht messbar', 'optional does not hide a field that is gone from every row');
  for (const bad of [{ optional: false }, { optional: 'ja' }]) assert.equal((await check(bad)).code, 2);
  fs.writeFileSync(list, JSON.stringify([{ id: 'c', pr: 1, gueltigAb: '2026-10-01', grund: 'g', board: 'full/energy', feld: 'marker', ticker: 'A', op: 'null', optional: true }]));
  assert.equal((await run({ exportBase: dir, erwartungen: list })).code, 2, 'optional belongs to a count');
  // The committed count entries over a partly present field carry it, the others do not need it.
  const committed = loadErwartungen(path.join(__dirname, '..', 'data-health', 'erwartungen.json')).filter(x => x.zaehle !== undefined); // main file plus data-health/erwartungen/*.json
  for (const x of committed) assert.equal(x.optional === true, ['ffoReason.code', 'revGrowthReason', 'ebitdaMarginReason', 'lampsUnjudged'].includes(x.feld), x.id);
});

test('invalid expectation file is exit 2, naming the entry', async () => {
  for (const [bad, msg] of [
    [{ op: 'between', ticker: 'AAA', feld: 'rank', min: 5 }, /min\/max/],
    [{ op: 'gt', ticker: 'AAA', feld: 'rank' }, /op unbekannt/],
    [{ op: 'null', feld: 'rank' }, /genau eines von ticker, name, zaehle/],
    [{ op: 'null', ticker: 'AAA' }, /feld fehlt/],
    [{ op: 'present', ticker: 'AAA', gueltigAb: '24.10.2026' }, /gueltigAb/],
    [{ op: 'present', ticker: 'AAA', board: 'full/energy.json' }, /board/],
    [{ op: 'contains', ticker: 'AAA', feld: 'name' }, /contains braucht/],
    [{ op: 'contains', ticker: 'AAA', feld: 'name', wert: '' }, /contains braucht einen nicht leeren wert/],
    [{ op: 'contains', ticker: 'AAA', feld: 'name', muster: '' }, /contains braucht/],
    [{ op: 'eq', zaehle: 'gm', feld: 'aus', wert: 1, track: 'profitable', board: 'filter/universum' }, /track ist dort nicht erlaubt/],
    [{ op: 'eq', zaehle: '', feld: 'aus', wert: 0, board: 'filter/universum' }, /zaehle darf kein leerer Text sein/],
    [{ op: 'eq', zaehle: '  ', feld: 'aus', wert: 0, board: 'filter/universum' }, /zaehle darf kein leerer Text sein/],
    [{ op: 'present', ticker: 'AAA', gueltigAb: '2026-10-24', gueltigBis: '2026-10-23' }, /gueltigBis ungültig oder vor gueltigAb/],
  ]) {
    const r = await verdicts([e(bad)]);
    assert.equal(r.code, 2, JSON.stringify(bad));
    assert.match(r.lines[0], msg);
  }
  const dup = await verdicts([e({ id: 'x', ticker: 'AAA', op: 'present' }), e({ id: 'x', ticker: 'AAA', op: 'present' })]);
  assert.equal(dup.code, 2);
  assert.match(dup.lines[0], /id doppelt/);
  const clash = await verdicts([e({ id: 'y', ticker: 'AAA', op: 'present' }), e({ gruppe: 'y', ticker: 'AAA', op: 'present' })]);
  assert.equal(clash.code, 2);
  assert.match(clash.lines[0], /gruppe y ist zugleich die id einer Erwartung/);
  const empty = await verdicts([]);
  assert.equal(empty.code, 2);
  assert.equal(empty.lines[0], 'Erwartungsdatei nicht prüfbar: Erwartungsdatei ist leer');
});

test('CLI exit codes 0 / 1 / 2 and the --out guard', async () => {
  const root = exportTree();
  const ok = erwFile([e({ ticker: 'AAA', feld: 'rank', op: 'eq', wert: 7 })]);
  const bad = erwFile([e({ ticker: 'AAA', feld: 'rank', op: 'eq', wert: 8 })]);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tageslauf-erw-out-')), 'neu', 'tiefer', 'bericht.json');
  let p = cli(['--export', root, '--erwartungen', ok, '--out', out]); // --out into a missing directory creates it
  assert.equal(p.status, 0, p.stdout + p.stderr);
  assert.match(p.stdout, /^1 von 1 Erwartungen erfüllt/);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).zusammenfassung.erfuellt, 1);
  p = cli(['--export', root, '--erwartungen', bad]);
  assert.equal(p.status, 1, p.stdout + p.stderr);
  assert.match(p.stdout, /\| nicht erfüllt \|/);
  p = cli(['--export', path.join(root, 'fehlt'), '--erwartungen', ok]);
  assert.equal(p.status, 2, p.stdout + p.stderr);
  assert.match(p.stdout, /^Export nicht ladbar: /);
  // One broken or missing board file: only its checks are nicht messbar, the others still run (exit 1).
  fs.writeFileSync(path.join(root, 'full', 'utilities.json'), '{kaputt');
  p = cli(['--export', root, '--erwartungen', erwFile([e({ ticker: 'AAA', board: 'any', op: 'present' }),
    e({ ticker: 'AAA', board: 'quality/energy', op: 'present' }), e({ ticker: 'AAA', feld: 'rank', op: 'eq', wert: 7 })])]);
  assert.equal(p.status, 1, p.stdout + p.stderr);
  assert.match(p.stdout, /^1 von 3 Erwartungen erfüllt, 0 nicht erfüllt, 2 nicht messbar/);
  assert.match(p.stdout, /Datei full\/utilities\.json nicht ladbar/);
  assert.match(p.stdout, /Datei quality\/energy\.json nicht ladbar/);
  p = cli(['--export', root, '--erwartungen', ok, '--datum', DAY, '--out', path.join(root, 'bericht.json')]);
  assert.equal(p.status, 2, '--out into the export tree is refused');
  assert.equal(fs.existsSync(path.join(root, 'bericht.json')), false);
  p = cli(['--export', root, '--erwartungen', ok, '--datum', DAY, '--out', ok]);
  assert.equal(p.status, 2, '--out onto the expectation file is refused');
  p = cli(['--export', root, '--erwartungen', ok, '--datum', '24.10.2026']);
  assert.equal(p.status, 2);
  p = cli(['--export', root, '--erwartungen', ok, '--datum']);
  assert.equal(p.status, 2, '--datum without a value is refused');
});

test('the committed data-health/erwartungen.json and data-health/erwartungen/*.json are valid', async () => {
  const list = validate(loadErwartungen(path.join(__dirname, '..', 'data-health', 'erwartungen.json')));
  assert.ok(list.length > 0);
  for (const x of list) assert.ok(x.pr > 0 && /^\d{4}-\d{2}-\d{2}$/.test(x.gueltigAb), x.id);
});

test('data-health/erwartungen/*.json is read after the main file; duplicate id across files, broken file, no directory', async () => {
  const root = exportTree();
  /** Main file plus directory files {name: content}; content is a list (written as JSON) or a raw string. */
  const tree = (main, files) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tageslauf-erw-dir-'));
    const file = path.join(dir, 'erwartungen.json');
    fs.writeFileSync(file, JSON.stringify(main));
    if (files) {
      fs.mkdirSync(path.join(dir, 'erwartungen'));
      for (const [name, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'erwartungen', name), typeof c === 'string' ? c : JSON.stringify(c));
    }
    return file;
  };
  const go = file => run({ exportBase: root, erwartungen: file });
  const main = [e({ id: 'main1', ticker: 'AAA', feld: 'rank', op: 'eq', wert: 7 })];
  // Directory entries are measured: one holds, one contradicts (exit 1); order is main file, then names sorted.
  const good = e({ id: 'p1', ticker: 'BBB', feld: 'rank', op: 'eq', wert: 12 });
  const wrong = e({ id: 'p2', ticker: 'BBB', feld: 'rank', op: 'eq', wert: 13 });
  let r = await go(tree(main, { 'pr2.json': [wrong], 'pr1.json': [good], 'notes.txt': 'ignored', 'sub.json.bak': '{kaputt' }));
  assert.equal(r.code, 1, r.lines.join('\n'));
  assert.deepEqual(r.report.ergebnisse.map(x => [x.id, x.urteil]), [['main1', 'erfüllt'], ['p1', 'erfüllt'], ['p2', 'nicht erfüllt']]);
  assert.match(r.lines[0], /^2 von 3 Erwartungen erfüllt, 1 nicht erfüllt/);
  // No directory, or an empty one: the main file alone, as before.
  assert.equal((await go(tree(main))).code, 0);
  assert.equal((await go(tree(main, {}))).code, 0);
  // The same id in two files is exit 2 and names both files; so is one id in two directory files.
  r = await go(tree(main, { 'pr1.json': [e({ id: 'main1', ticker: 'AAA', op: 'present' })] }));
  assert.equal(r.code, 2);
  assert.match(r.lines[0], /^Erwartungsdatei nicht prüfbar: Erwartung main1: id doppelt \(erwartungen\.json und erwartungen\/pr1\.json\)/);
  r = await go(tree(main, { 'a.json': [good], 'b.json': [good] }));
  assert.equal(r.code, 2);
  assert.match(r.lines[0], /id doppelt \(erwartungen\/a\.json und erwartungen\/b\.json\)/);
  // A file that does not parse, or is not an array, is named; entries in a directory file are validated like the others.
  r = await go(tree(main, { 'pr7.json': '[{kaputt' }));
  assert.equal(r.code, 2);
  assert.match(r.lines[0], /^Erwartungsdatei nicht prüfbar: pr7\.json: /);
  r = await go(tree(main, { 'pr8.json': { id: 'x' } }));
  assert.equal(r.code, 2);
  assert.match(r.lines[0], /erwartungen\/pr8\.json: Erwartungsdatei ist kein Array/);
  r = await go(tree(main, { 'pr9.json': [e({ id: 'bad', op: 'gt', ticker: 'AAA', feld: 'rank' })] }));
  assert.equal(r.code, 2);
  assert.match(r.lines[0], /Erwartung bad: op unbekannt/);
  // A gruppe may span files; the report may not be written into the directory.
  r = await go(tree(main, { 'pr1.json': [e({ id: 'g1', gruppe: 'G', ticker: 'AAA', feld: 'rank', op: 'eq', wert: 99 })], 'pr2.json': [e({ id: 'g2', gruppe: 'G', ticker: 'AAA', feld: 'rank', op: 'eq', wert: 7 })] }));
  assert.equal(r.code, 0, r.lines.join('\n'));
  const file = tree(main, { 'pr1.json': [good] });
  const p = cli(['--export', root, '--erwartungen', file, '--out', path.join(path.dirname(file), 'erwartungen', 'bericht.json')]);
  assert.equal(p.status, 2, '--out into the expectation directory is refused');
});

test('https/http base: one fetch per file; a 404 board is nicht messbar, a 404 index.json is exit 2', async () => {
  const root = exportTree();
  const hits = {};
  const server = http.createServer((req, res) => {
    hits[req.url] = (hits[req.url] || 0) + 1;
    const file = path.join(root, req.url.replace(/^\/v1\//, ''));
    if (!req.url.startsWith('/v1/') || !fs.existsSync(file)) { res.statusCode = 404; return res.end('404: Not Found'); }
    res.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  try {
    const r = await verdicts([
      e({ ticker: 'AAA', feld: 'rank', op: 'eq', wert: 7 }),
      e({ ticker: 'BBB', feld: 'rank', op: 'eq', wert: 12 }),
      e({ ticker: 'DUP', board: 'any', op: 'present' }),
    ], base + '/');
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.deepEqual(hits, { '/v1/index.json': 1, '/v1/full/energy.json': 1, '/v1/full/utilities.json': 1, '/v1/filter/universum.json': 1 }); // the deadline report reads the filter feed once
    const missing = await verdicts([e({ ticker: 'AAA', board: 'quality/energy', op: 'present' })], base);
    assert.equal(missing.code, 1);
    assert.deepEqual(missing.u, ['nicht messbar']);
    assert.ok(missing.lines.some(l => l.includes('quality/energy.json: HTTP 404')), missing.lines.join('\n'));
    const noIndex = await verdicts([e({ ticker: 'AAA', op: 'present' })], base + '/nichts');
    assert.equal(noIndex.code, 2);
    assert.match(noIndex.lines[0], /^Export nicht ladbar: index\.json: HTTP 404/);
  } finally {
    server.close();
  }
});

(async () => {
  for (const [name, fn] of cases) {
    await fn();
    passed++;
    console.log('ok ' + name);
  }
  console.log(`tageslauf-erwartungen: ${passed}/${cases.length} passed`);
})().catch(err => { console.error(err); process.exitCode = 1; });
